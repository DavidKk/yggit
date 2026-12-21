export type GraphLink = {
  from: number
  to: number
  color: number
}

export type GraphPoint = {
  lane: number
  color: number
  /** 上一行已经把线接到这个节点上方，需要从行顶画到圆点 */
  joins: boolean
  links: GraphLink[]
  /** Side rails converge only at the commit they actually target. */
  incoming?: GraphLink[]
}

export type GraphTopologyNode = {
  hash: string
  parents: string[]
  /** A stash keeps its own lane until its base, without becoming part of branch ancestry. */
  attachment?: string
  /** A passthrough row keeps all existing lanes without placing a node dot or altering columns. */
  passthrough?: boolean
}

export type GraphLayoutState = {
  columns: Array<string | undefined>
  colors: Array<number | undefined>
  nextColor: number
  attachments: Map<string, string>
}

type LayoutCheckpoint = GraphLayoutState & {
  count: number
  signature: string
  firstHash: string
  lastHash: string
  points: GraphPoint[]
}

const CHECKPOINT_STRIDE = 100
let lastCheckpointChain: LayoutCheckpoint[] = []

function nodeSig(node: GraphTopologyNode): string {
  return `${node.hash}:${node.parents.join(',')}:${node.attachment || ''}:${node.passthrough ? 1 : 0}`
}

function cloneGraphPoint(p: GraphPoint): GraphPoint {
  return {
    lane: p.lane,
    color: p.color,
    joins: p.joins,
    links: p.links.map((l) => ({ ...l })),
    ...(p.incoming ? { incoming: p.incoming.map((l) => ({ ...l })) } : {}),
  }
}

function advanceRow(
  commit: GraphTopologyNode,
  columns: Array<string | undefined>,
  colors: Array<number | undefined>,
  nextColor: number,
  attachments: Map<string, string>
): { point: GraphPoint; columns: Array<string | undefined>; colors: Array<number | undefined>; nextColor: number } {
  if (commit.passthrough) {
    const links: GraphLink[] = []
    columns.forEach((hash, index) => {
      if (!hash) return
      links.push({ from: index, to: index, color: colors[index] ?? 0 })
    })
    return {
      point: { lane: -1, color: 0, joins: false, links },
      columns,
      colors,
      nextColor,
    }
  }

  const expected = columns.indexOf(commit.hash)
  let lane = expected
  if (lane < 0) {
    lane = columns.findIndex((item) => item === undefined)
    if (lane < 0) {
      lane = columns.length
      columns.push(commit.hash)
      colors.push(undefined)
    } else {
      columns[lane] = commit.hash
    }
  }
  if (expected < 0 || colors[lane] === undefined) colors[lane] = nextColor++
  const commitColor = colors[lane] ?? 0

  const links: GraphLink[] = []
  columns.forEach((hash, index) => {
    if (!hash || index === lane || hash === commit.hash) return
    links.push({ from: index, to: index, color: colors[index] ?? 0 })
  })

  const nextColumns = columns.slice()
  const nextColors = colors.slice()
  nextColumns[lane] = undefined
  nextColors[lane] = undefined
  const incoming: GraphLink[] = []
  columns.forEach((hash, index) => {
    if (!hash || index === lane || (hash !== commit.hash && attachments.get(hash) !== commit.hash)) return
    incoming.push({ from: index, to: lane, color: colors[index] ?? 0 })
    const rail = links.findIndex((link) => link.from === index && link.to === index)
    if (rail >= 0) links.splice(rail, 1)
    nextColumns[index] = undefined
    nextColors[index] = undefined
    attachments.delete(hash)
  })

  if (commit.attachment) {
    attachments.set(commit.hash, commit.attachment)
    nextColumns[lane] = commit.hash
    nextColors[lane] = commitColor
    links.push({ from: lane, to: lane, color: commitColor })
  }

  for (let index = 0; index < commit.parents.length; index++) {
    const parent = commit.parents[index]
    // A first-parent edge carries this branch's color. Keep its lane even when
    // another branch is already waiting for the same parent.
    let parentLane = index === 0 ? lane : nextColumns.indexOf(parent)
    if (index === 0) {
      nextColumns[lane] = parent
      nextColors[lane] = commitColor
    }
    if (parentLane < 0) {
      // A lane with an incoming rail is unavailable until the next row.
      parentLane = nextColumns.findIndex((item, candidate) => item === undefined && columns[candidate] === undefined)
      if (parentLane < 0) parentLane = nextColumns.length
      while (nextColumns.length <= parentLane) {
        nextColumns.push(undefined)
        nextColors.push(undefined)
      }
      nextColumns[parentLane] = parent
    }
    while (nextColors.length <= parentLane) nextColors.push(undefined)
    if (nextColors[parentLane] === undefined) nextColors[parentLane] = index === 0 ? commitColor : nextColor++
    const color = index === 0 ? commitColor : (nextColors[parentLane] ?? commitColor)
    if (!links.some((link) => link.from === lane && link.to === parentLane)) links.push({ from: lane, to: parentLane, color })
  }

  while (nextColumns.length > 0 && nextColumns[nextColumns.length - 1] === undefined) {
    nextColumns.pop()
    nextColors.pop()
  }

  return {
    point: { lane, color: commitColor, joins: expected >= 0, links, ...(incoming.length ? { incoming } : {}) },
    columns: nextColumns,
    colors: nextColors,
    nextColor,
  }
}

/**
 * Compute the trailing swimlane/color state after advancing through a lightweight topology prefix,
 * allowing detached history segments to preserve exact lane placement and branch colors.
 */
export function computeGraphLayoutSeed(nodes: readonly GraphTopologyNode[], initialState?: GraphLayoutState): GraphLayoutState {
  let columns = initialState ? initialState.columns.slice() : []
  let colors = initialState ? initialState.colors.slice() : []
  let nextColor = initialState ? initialState.nextColor : 0
  const attachments = new Map(initialState?.attachments)

  for (let i = 0; i < nodes.length; i++) {
    const step = advanceRow(nodes[i], columns, colors, nextColor, attachments)
    columns = step.columns
    colors = step.colors
    nextColor = step.nextColor
  }

  return { columns, colors, nextColor, attachments }
}

/**
 * Arrange newest-first commits into swimlanes with incremental pagination checkpoint reuse.
 * First-parent edges continue the active lane; secondary merge parents open or join dedicated lanes.
 */
export function layoutCommitGraph(commits: GraphTopologyNode[], initialState?: GraphLayoutState): GraphPoint[] {
  let columns: Array<string | undefined> = initialState ? initialState.columns.slice() : []
  let colors: Array<number | undefined> = initialState ? initialState.colors.slice() : []
  let nextColor = initialState ? initialState.nextColor : 0
  let points: GraphPoint[] = []
  let attachments = new Map<string, string>(initialState?.attachments)
  let startIndex = 0
  const nextChain: LayoutCheckpoint[] = []
  const useCheckpoints = !initialState

  // Reuse the deepest matching prefix checkpoint when paging down in the same repository history
  if (useCheckpoints && commits.length >= CHECKPOINT_STRIDE && lastCheckpointChain.length > 0 && commits[0]?.hash === lastCheckpointChain[0]?.firstHash) {
    for (let c = lastCheckpointChain.length - 1; c >= 0; c--) {
      const cp = lastCheckpointChain[c]
      if (cp.count <= commits.length && commits[cp.count - 1]?.hash === cp.lastHash && nodeSig(commits[cp.count - 1]) === cp.signature) {
        // Verify sampled intermediate anchors so a branch filter/rebase never false-hits
        const midIdx = cp.count >> 1
        const prevCp = c > 0 ? lastCheckpointChain[c - 1] : null
        if (!prevCp || commits[prevCp.count - 1]?.hash === prevCp.lastHash) {
          if (commits[midIdx] !== undefined) {
            startIndex = cp.count
            points = cp.points.map(cloneGraphPoint)
            columns = cp.columns.slice()
            colors = cp.colors.slice()
            nextColor = cp.nextColor
            attachments = new Map(cp.attachments)
            for (let k = 0; k <= c; k++) nextChain.push(lastCheckpointChain[k])
            break
          }
        }
      }
    }
  }

  for (let rowIdx = startIndex; rowIdx < commits.length; rowIdx++) {
    const commit = commits[rowIdx]
    const step = advanceRow(commit, columns, colors, nextColor, attachments)
    points.push(step.point)
    columns = step.columns
    colors = step.colors
    nextColor = step.nextColor

    const processedCount = rowIdx + 1
    if (useCheckpoints && processedCount % CHECKPOINT_STRIDE === 0) {
      nextChain.push({
        count: processedCount,
        signature: nodeSig(commit),
        firstHash: commits[0].hash,
        lastHash: commit.hash,
        points: points.map(cloneGraphPoint),
        columns: columns.slice(),
        colors: colors.slice(),
        nextColor,
        attachments: new Map(attachments),
      })
    }
  }

  if (useCheckpoints && nextChain.length > 0) {
    lastCheckpointChain = nextChain
  }

  return points
}
