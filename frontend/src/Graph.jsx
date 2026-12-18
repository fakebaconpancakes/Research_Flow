import React, {useState, useRef} from 'react'
import {ListTree, Telescope, Scale, FileText, Check, Minus, Plus, Maximize, AlertCircle, AlertTriangle, Loader} from 'lucide-react'

export const nodes = {
  planner: ['Planner', ListTree, 'Decide next step'],
  researcher: ['Researcher', Telescope, 'Collect sources'],
  evaluator: ['Evaluator', Scale, 'Assess evidence'],
  responder: ['Responder', FileText, 'Deliver response']
}

export default function Graph({events, selected, choose}) {
  const [zoom, setZoom] = useState(0.8)
  const [offset, move] = useState([0,0])
  const drag = useRef()
  const reached = id => events.some(e => e.node === id && e.type === 'node_started')
  const loop = events.some(e => e.node === 'evaluator' && e.target === 'researcher')
  const direct = events.some(e => e.node === 'planner' && e.target === 'responder')
  const passes = events.filter(e => e.type === 'node_started' && e.node === 'researcher').length
  const toolFailures = events.filter(e => e.node === 'researcher' && e.type === 'tool_failed')
  const latest = events.at(-1)
  const currentStep = events.findLast(e=>e.type.startsWith('node_'))
  const activeNode = latest?.type==='route_selected' ? latest.target
    : currentStep?.type==='node_started' && latest?.type!=='run_failed' ? currentStep.node : ''
  const passLabel = passes
    ? latest?.type==='run_completed' || latest?.type==='run_failed'
      ? passes+(passes===1?' research pass':' research passes')
      : 'Research pass '+passes+' of 2'
    : direct ? 'No search needed for this turn' : 'No research passes yet'

  return <><div className="graph-progress">
    <span>{passLabel}</span>
    {loop && <span>Extra search for missing evidence</span>}
  </div><div className="canvas" onPointerDown={e=>{
    if(e.target.closest('button')) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = [e.clientX-offset[0], e.clientY-offset[1]]
  }} onPointerMove={e=>{
    if(drag.current) move([e.clientX-drag.current[0],e.clientY-drag.current[1]])
  }} onLostPointerCapture={()=>drag.current=null}>
    <div className="map" style={{transform:'translate('+offset[0]+'px,'+offset[1]+'px) scale('+zoom+')'}}>
      <svg viewBox="0 0 600 310" aria-hidden="true">
        <defs>{['#536966','#88a9a2','#ffd295'].map((color,i)=>
          <marker id={'end'+i} key={color} markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto">
            <path d="M0 0L6 3L0 6" fill={color}/>
          </marker>)}</defs>
        {[
          ['M217 58H381', reached('researcher'), activeNode==='researcher' && !loop],
          ['M455 107V201', reached('evaluator'), activeNode==='evaluator'],
          ['M529 202V109', loop, activeNode==='researcher' && loop],
          ['M383 252H219', reached('responder') && !direct, activeNode==='responder' && !direct],
          ...(direct ? [['M108 107V201',true,activeNode==='responder']] : [])
        ].map(([path,used,active],i)=>{
          const tone = active ? 2 : used ? 1 : 0
          return <path key={path} d={path} stroke={['#536966','#88a9a2','#ffd295'][tone]}
            strokeWidth={active?3:2} strokeDasharray={i===2?'6 5':undefined} markerEnd={'url(#end'+tone+')'}/>
        })}
      </svg>
      <span className="route top">Search</span>
      <span className="route bottom">Answer</span>
      <span className={'route retry '+(loop?'used':'')} title="Search again when an objective still needs evidence">More evidence</span>
      {Object.entries(nodes).map(([id,[title,Icon,info]])=>{
        const last = events.findLast(e=>e.node===id && e.type.startsWith('node_'))
        const status = last?.type || 'pending'
        const statusLabel = {node_started:'Running', node_completed:'Done', node_failed:'Failed'}[status]
        const StatusIcon = {node_started:Loader,node_completed:Check,node_failed:AlertCircle}[status]
        const failedCalls = id==='researcher' ? toolFailures.length : 0
        const warning = failedCalls===1?'1 tool error':failedCalls+' tool errors'
        return <button key={id} className={'step '+id+' '+status} aria-pressed={selected===id}
          onClick={()=>choose(id)}
          aria-label={title+' '+status.replace('node_','')+(failedCalls?', '+warning:'')}
          title={failedCalls?toolFailures.map(e=>e.tool+' · Pass '+e.pass+' · '+e.outcome).join('\n'):undefined}>
          <span className="icon"><Icon/></span>
          <span>{title}<small>{last && (id==='researcher' || id==='evaluator') ? 'Pass '+last.pass+' · '+statusLabel : statusLabel || info}</small></span>
          {failedCalls>0 && <span className="tool-warning"><AlertTriangle aria-hidden="true"/>{warning}</span>}
          {StatusIcon && <StatusIcon className={status==='node_started'?'status spinning':'status'}/>}
        </button>
      })}
    </div>
    <div className="zoom flex items-center">
      <button title="Zoom out" onClick={()=>setZoom(Math.max(.6,zoom-.2))}><Minus/></button>
      <span>{Math.round(zoom*100)}%</span>
      <button title="Zoom in" onClick={()=>setZoom(Math.min(2,zoom+.2))}><Plus/></button>
      <button title="Fit graph" onClick={()=>{setZoom(1);move([0,0])}}><Maximize/></button>
    </div>
  </div>
  </>
}
