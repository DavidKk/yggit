import type { GitAgentMessages } from '@/lib/i18n/messages/agent-types'

export const branchAuditEn: GitAgentMessages['branchAudit'] = {
  prefix: 'Prefix {value}',
  author: 'Tip author {value}',
  mergedInto: 'Merged into {value}',
  notMergedInto: 'Unmerged into {value}',
  local: 'Matching local branches ({count})',
  remote: 'Matching remote-tracking branches ({count})',
  merged: 'Merged',
  partial: 'Showing {shown} of {count} matches.',
  failed: 'Could not verify the matching branches for this query.',
}

export const branchAuditZh: GitAgentMessages['branchAudit'] = {
  prefix: '分支前缀 {value}',
  author: '最新提交作者 {value}',
  mergedInto: '已合并到 {value}',
  notMergedInto: '未合并到 {value}',
  local: '符合条件的本地分支（{count} 个）',
  remote: '符合条件的远程跟踪分支（{count} 个）',
  merged: '已合并',
  partial: '共 {count} 个匹配结果，当前显示 {shown} 个。',
  failed: '无法核实符合此次查询条件的分支。',
}

export const branchAuditCht: GitAgentMessages['branchAudit'] = {
  prefix: '分支前綴 {value}',
  author: '最新提交作者 {value}',
  mergedInto: '已合併到 {value}',
  notMergedInto: '未合併到 {value}',
  local: '符合條件的本機分支（{count} 個）',
  remote: '符合條件的遠端追蹤分支（{count} 個）',
  merged: '已合併',
  partial: '共 {count} 個符合結果，目前顯示 {shown} 個。',
  failed: '無法核實符合此次查詢條件的分支。',
}

export const branchAuditJa: GitAgentMessages['branchAudit'] = {
  prefix: 'ブランチ名の接頭辞 {value}',
  author: '最新コミットの作成者 {value}',
  mergedInto: '{value} にマージ済み',
  notMergedInto: '{value} に未マージ',
  local: '条件に一致するローカルブランチ（{count} 件）',
  remote: '条件に一致するリモート追跡ブランチ（{count} 件）',
  merged: 'マージ済み',
  partial: '一致する {count} 件のうち {shown} 件を表示しています。',
  failed: '今回の条件に一致するブランチを確認できませんでした。',
}
