import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import http from 'node:http'
const requireSmoke = createRequire('/tmp/ddj-smoke/package.json')
const React = requireSmoke('react')
const ReactDOMClient = requireSmoke('react-dom/client')
const { act } = requireSmoke('react-dom/test-utils')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const { JSDOM } = await import('/tmp/ddj-smoke/node_modules/jsdom/lib/api.js')
const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost/' })
const { window } = dom
globalThis.window = window; globalThis.document = window.document
globalThis.HTMLElement = window.HTMLElement; globalThis.Element = window.Element; globalThis.Node = window.Node
globalThis.getComputedStyle = window.getComputedStyle
globalThis.requestAnimationFrame = (cb) => setTimeout(cb, 0)
globalThis.IS_REACT_ACT_ENVIRONMENT = true; window.IS_REACT_ACT_ENVIRONMENT = true
window.confirm = () => true
const backendFetch = (url, init) => new Promise((resolve) => {
  const target = new URL(url, 'http://local')
  if (!target.pathname.startsWith('/ddj-api')) return resolve(new Response(JSON.stringify({ok:true}),{status:200,headers:{'content-type':'application/json'}}))
  const path = target.pathname.replace('/ddj-api','') + target.search
  const req = http.request({host:'127.0.0.1',port:19999,path,method:(init&&init.method)||'GET',headers:{accept:'application/json'}}, (res) => {
    const chunks=[]; res.on('data',c=>chunks.push(c)); res.on('end',()=>resolve(new Response(Buffer.concat(chunks),{status:res.statusCode||500,headers:{'content-type':res.headers['content-type']||'application/json'}})))
    res.on('error',()=>resolve(new Response('{}',{status:502})))
  })
  req.on('error',()=>resolve(new Response('{}',{status:502}))); req.end()
})
globalThis.fetch = backendFetch; window.fetch = backendFetch
const errors=[]; const oe=console.error; console.error=(...a)=>{const t=a.map(x=>x&&x.stack?x.stack:String(x)).join(' '); if(!/not wrapped in act|ReactDOMTestUtils.act/.test(t)) errors.push(t)}
let captured
window.__ModuleLoader__ = { load(spec){captured=spec} }
new Function('window','require',readFileSync('client.js','utf8'))(window,(n)=>{if(n==='react')return React;throw new Error(n)})
const plugin = captured.factory((n)=>React)
const regs=[]; plugin.apply({ layout:{selectPanel(){}}, slots:{inject(_n,cb){cb()},register(o,c){regs.push({o,c});return()=>{}}}, inject(_d,cb){ cb({ slots:{inject(_n,cb2){cb2()},register(o,c){regs.push({o,c});return()=>{}}}, effect(fn){return fn()}, sidebarRightTabs:{register(){return()=>{}}}, sidebarRight:{openTab(){}} }) } })
console.log('regs:', regs.map(r=>r.o.name+':'+String(r.o.key||r.o.id)).join(', '))
const dashReg = regs.find(r=>r.o.name==='sidebar.right.pane.tab' && r.o.key.includes('rightbar-dashboard'))
const root = ReactDOMClient.createRoot(document.getElementById('root'))
await act(async()=>{ root.render(React.createElement(dashReg.c)); await sleep(120) })
await sleep(200)
await act(async()=>{ await sleep(2500) })
console.log('initial errors', errors.length, errors.slice(0,2).map(e=>e.split('\n')[0]))
const text = document.body.textContent.replace(/\s+/g,' ').trim()
console.log('text len', text.length, 'cards', document.querySelectorAll('.ddj-dash-card').length)
console.log('tail:', text.slice(-300))
const toggles = Array.from(document.querySelectorAll('.ddj-pulse-section-toggle'))
console.log('toggles', toggles.map(t=>t.textContent).join(' | '))
for (const label of ['audit','remote','results','continuation']) {
  errors.length = 0
  const btn = document.querySelector(`[data-toggle="${label}"]`)
  try {
    await act(async()=>{ btn.dispatchEvent(new window.MouseEvent('click',{bubbles:true})); await sleep(600) })
  } catch (e) { errors.push('thrown: ' + (e && e.stack || e)) }
  console.log(`click ${label}: errors=${errors.length} details=${document.querySelectorAll('.ddj-dash-detail').length} hasAudit=${document.body.textContent.includes('引用核验（文献库')} hasRemote=${document.body.textContent.includes('DSH Remote')}`)
  for (const e of errors.slice(0,2)) console.log(e.split('\n').slice(0,6).join('\n'))
}
try { window.close() } catch {}
process.exit(errors.length ? 1 : 0)
