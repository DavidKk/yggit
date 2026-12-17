'use client'

/**
 * Slim offline Monaco bundle for Yggit's Markdown / prompt / diff editors.
 * Uses official `monaco-editor` subpath exports (`editor` + `features/register.all` + core Monarch grammars),
 * avoiding `cdn.jsdelivr.net` network fetches while excluding 16+ MB of unused language compiler workers.
 */
import 'monaco-editor/features/register.all'
import 'monaco-editor/languages/definitions/css/register'
import 'monaco-editor/languages/definitions/html/register'
import 'monaco-editor/languages/definitions/javascript/register'
import 'monaco-editor/languages/definitions/markdown/register'
import 'monaco-editor/languages/definitions/python/register'
import 'monaco-editor/languages/definitions/rust/register'
import 'monaco-editor/languages/definitions/shell/register'
import 'monaco-editor/languages/definitions/typescript/register'
import 'monaco-editor/languages/definitions/xml/register'
import 'monaco-editor/languages/definitions/yaml/register'

import * as monacoApi from 'monaco-editor/editor'

export default monacoApi
