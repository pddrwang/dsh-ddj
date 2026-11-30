/**
 * 把 src/shared.js + src/modules/*.js + src/shell.js 拼成浏览器端的 client.js。
 * 模块文件按文件名排序；每个模块用 `MODULES.push({ id, label, order, View })` 注册。
 *
 * 用法：node build.mjs
 */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'

const root = new URL('.', import.meta.url)
const read = (path) => readFileSync(new URL(path, root), 'utf8')
const moduleFiles = readdirSync(new URL('src/modules/', root))
  .filter((name) => name.endsWith('.js'))
  .sort()

const body = [
  read('src/shared.js'),
  ...moduleFiles.map((name) => read(`src/modules/${name}`)),
  read('src/shell.js'),
].join('\n\n')

const output = `/* 由 build.mjs 生成，请编辑 src/ 下的源码 */
window.__ModuleLoader__.load({
  id: '@local/dsh-ddj-workbench',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React
    const MODULES = []

${body
  .split('\n')
  .map((line) => (line ? '    ' + line : line))
  .join('\n')}
  },
})
`

writeFileSync(new URL('client.js', root), output)
console.log(`client.js: ${output.length} bytes, ${moduleFiles.length} modules (${moduleFiles.join(', ')})`)
