import React, {useEffect,useState,useRef} from 'react'
import {Bookmark, BookmarkCheck, ArrowUpRight, Network, Plus, Minus, Maximize, Search, BookOpen} from 'lucide-react'
import {EvidenceCard, sameSource} from './Evidence'
import './discovery.css'

const plant = 'https://arxiv.org/abs/1911.10317'
const nuru = 'https://pmc.ncbi.nlm.nih.gov/articles/PMC7775399/'
const openAlexId = url => url?.match(/^https:\/\/openalex\.org\/(W\d+)$/)?.[1]
// Selected references from PlantDoc, with cross-links from the MobileNets bibliography.
const references = [
  ['Mohanty',2016,'Image-based plant disease detection with deep learning','https://doi.org/10.3389/fpls.2016.01419'],
  ['Fuentes',2017,'Real-time recognition of tomato diseases and pests','https://doi.org/10.3390/s17092022'],
  ['Howard',2017,'MobileNets for mobile vision','https://arxiv.org/abs/1704.04861'],
  ['Liu',2016,'SSD: Single Shot MultiBox Detector','https://arxiv.org/abs/1512.02325'],
  ['Simonyan',2014,'Very deep networks for large-scale image recognition','https://arxiv.org/abs/1409.1556'],
  ['Szegedy',2015,'Going deeper with convolutions','https://arxiv.org/abs/1409.4842']
].map(([author,year,title,url])=>({title,year,url,authors:[author+' et al.'],kind:'Selected reference'}))

function buildLibrary(sources,expanded){
  const papers = new Map()
  const edges = []
  function add(paper){
    if(!papers.has(paper.url)) papers.set(paper.url,paper)
  }
  for(const s of sources){
    if(s.url===plant) add({...s,title:'PlantDoc: A Dataset for Visual Plant Disease Detection',authors:['Singh et al.'],year:2019})
    else if(s.url===nuru) add({...s,authors:['Mrisho et al.'],year:2020})
    else add(s)
  }
  if(papers.has(plant)){
    references.forEach(p=>{
      add(p)
      edges.push([plant,p.url])
    })
    for(const ref of references.slice(3)) edges.push([references[2].url,ref.url])
  }
  for(const [url,group] of Object.entries(expanded)){
    add(group.seed)
    for(const p of group.references){add(p);edges.push([url,p.url])}
    for(const p of group.citations){add(p);edges.push([p.url,url])}
  }
  return {papers:[...papers.values()],edges}
}

function label(paper){
  const name = paper.authors?.[0]?.split(' et al.')[0].split(' ').at(-1)
  return name || paper.title.slice(0,16)
}

function PaperMap({papers,edges,seeds,current,pick,referenceFocus,toggleReferences}){
  const [scale,setScale] = useState(1)
  const [offset,move] = useState([0,0])
  const drag = useRef()
  const visible = papers.slice(0,17)
  const points = new Map()
  visible.forEach((p,i)=>{
    const ring = i>8 ? 2 : 1
    const count = ring===1 ? Math.min(8,visible.length-1) : visible.length-9
    const angle = (i-1)*Math.PI*2/Math.max(1,count) - 2.35 + (ring===2 ? 0.4 : 0)
    const radius = visible.length<=9 ? 183 : (ring===1 ? 110 : 210)
    points.set(p.url, i===0?[300,250]:[300+Math.cos(angle)*radius*1.12,250+Math.sin(angle)*radius*.91])
  })
  const links = edges.filter(([a,b])=>points.has(a)&&points.has(b))
  const targets = new Set(links.filter(([from])=>from===referenceFocus).map(([,to])=>to))
  return <div className="paperCanvas" onPointerDown={e=>{
    if(e.target.closest('button')) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current=[e.clientX-offset[0],e.clientY-offset[1]]
  }} onPointerMove={e=>{
    if(drag.current) move([e.clientX-drag.current[0],e.clientY-drag.current[1]])
  }} onLostPointerCapture={()=>drag.current=null}>
    <div className="constellation" style={{transform:'translate('+offset[0]+'px,'+offset[1]+'px) scale('+scale+')'}}>
      <svg viewBox="0 0 600 500" aria-hidden="true">
        <defs>
          <marker id="arrow" refX="8" refY="4" markerWidth="9" markerHeight="9" orient="auto"><path d="M0 0L8 4L0 8" fill="#76a398"/></marker>
          <marker id="reference-arrow" refX="8" refY="4" markerWidth="9" markerHeight="9" orient="auto"><path d="M0 0L8 4L0 8" fill="#106b53"/></marker>
        </defs>
        {links.map(([a,b],i)=>{
          const [x,y]=points.get(a), [tx,ty]=points.get(b)
          const distance=Math.hypot(tx-x,ty-y)
          const trim=20/distance
          const highlighted = a===referenceFocus
          return <line key={i} x1={x} y1={y} x2={tx+(x-tx)*trim} y2={ty+(y-ty)*trim}
            className={highlighted?'reference-link':undefined}
            opacity={referenceFocus && !highlighted?0.2:1}
            stroke={highlighted?'#106b53':a===current.url||b===current.url?'#76a398':'#c0cad3'}
            strokeWidth={highlighted?2.5:1.5} markerEnd={highlighted?'url(#reference-arrow)':'url(#arrow)'}/>
        })}
      </svg>
      {visible.map(p=>{
        const [x,y]=points.get(p.url)
        return <button key={p.url} style={{left:x/6+'%',top:y/5+'%'}} title={p.title} aria-label={p.title}
          className={['orb',seeds.has(p.url)?'seed':'',targets.has(p.url)?'reference-target':''].join(' ')}
          aria-pressed={p.url===current.url} onClick={()=>pick(p)}
          onDoubleClick={seeds.has(p.url)?()=>toggleReferences(p):undefined}>
          <span>{label(p)}{p.year?' · '+p.year:''}</span>
        </button>
      })}
    </div>
    <div className="mapKey"><span>Run source</span><span>Related paper</span>→ Cites</div>
    <div className="zoom flex items-center">
      <button title="Zoom out" onClick={()=>setScale(Math.max(.5,scale-.2))}><Minus/></button>
      <button title="Zoom in" onClick={()=>setScale(Math.min(2.5,scale+.2))}><Plus/></button>
      <button title="Fit map" onClick={()=>{setScale(1);move([0,0])}}><Maximize/></button>
    </div>
    {papers.length>17 && <small>Showing 17 of {papers.length}</small>}
  </div>
}

function loadSaved(){
  try {return JSON.parse(localStorage.getItem('rf-library')) || []}
  catch {return []}
}

export default function Discovery({events,evaluation,focusSource,openEvidence,offline=false}){
  const [saved,save] = useState(loadSaved)
  const [onlySaved,filterSaved] = useState(false)
  const [query,search] = useState('')
  const [selected,select] = useState('')
  const [expanded,expand] = useState({})
  const [loading,load] = useState(false)
  const [notice,notify] = useState('')
  const [referenceFocus,setReferenceFocus] = useState('')
  const sources = events.findLast(e=>e.node==='researcher' && e.output)?.output.sources || evaluation?.sources || []
  const lastFocus = useRef(null)
  useEffect(()=>{
    if(!focusSource || focusSource===lastFocus.current) return
    const match = sources.find(paper=>paper.url===focusSource.url) || sources.find(paper=>sameSource(paper,focusSource))
    if(!match) return
    lastFocus.current = focusSource
    search('')
    filterSaved(false)
    select(match.url)
    setReferenceFocus('')
    notify('')
  },[focusSource,sources])
  const seeds = new Set(sources.map(s=>s.url))
  const {papers,edges} = buildLibrary(sources,expanded)
  const collection = onlySaved?saved:papers
  const list = collection.filter(p=>[p.title,p.year,...(p.authors||[])].join(' ').toLowerCase().includes(query.toLowerCase()))
  const current = list.find(p=>p.url===selected) || list[0]
  const findings = evaluation?.evidence.filter(item=>sameSource(item.source,current)) || []
  const objectives = [...new Set(findings.map(item=>item.objective))]
  const marked = saved.some(p=>p.url===current?.url)
  function pick(p){
    if(p.url!==current?.url){
      setReferenceFocus('')
      notify('')
    }
    select(p.url)
  }
  function toggle(){
    const next = marked?saved.filter(p=>p.url!==current.url):[current,...saved]
    try {localStorage.setItem('rf-library',JSON.stringify(next));save(next)}
    catch {notify('Browser storage is unavailable.')}
  }
  const id = !offline && openAlexId(current?.url)
  async function discover(paper, showAll=false){
    if(loading) return
    load(true)
    notify('')
    try{
      const res = await fetch('/papers/'+openAlexId(paper.url))
      const data = await res.json()
      if(!res.ok) throw Error(data.detail || 'Could not load papers.')
      expand(previous=>({...previous,[paper.url]:{...data,seed:paper}}))
      if(showAll){
        search('')
        filterSaved(false)
      }
      if(!data.references.length && !data.citations.length) notify('No linked papers returned.')
    } catch(err){notify(err.message)}
    finally{load(false)}
  }
  function toggleReferences(paper){
    const next = referenceFocus===paper.url?'':paper.url
    setReferenceFocus(next)
    if(!offline && next && !expanded[next] && openAlexId(next)) discover(paper)
  }
  const showingReferences = referenceFocus===current?.url
  return <div className="library">
    <div className="panel shelf">
      <div className="tabs flex">{['Explore','Saved'].map((name,i)=>
        <button key={name} aria-pressed={onlySaved===Boolean(i)} onClick={()=>{filterSaved(Boolean(i));search('');notify('')}}>
          {name} {i?saved.length:papers.length}</button>)}</div>
      <label className="filter"><Search/><input placeholder="Filter by title, author or year" value={query} onChange={e=>search(e.target.value)}/></label>
      <div className="paperList">{list.map(p=><button key={p.url} aria-pressed={p===current} onClick={()=>pick(p)}>
        <span>{p.title}</span><small>{p.authors?.[0] || p.kind} {p.year}</small>
      </button>)}
      {!list.length && <p>{query?'No matches.':onlySaved?'Save a source from Explore to keep it here.':'Run a question to explore its sources.'}</p>}</div>
    </div>
    {current && <>
      <div className="panel middle"><div className="bar"><Network/>Paper map<span className="ml-auto font-normal text-xs">Double-click a green node</span></div>
        <PaperMap papers={list} edges={edges} seeds={seeds} current={current} pick={pick}
          referenceFocus={showingReferences?referenceFocus:''} toggleReferences={toggleReferences}/>
      </div>
      <div className="panel paperDetail">
        <div className="bar"><BookOpen/>Source details</div>
        <div className="content">
          <div className="meta">{current.kind} {current.year}</div>
          <h2>{current.title}</h2>
          <p>{current.authors?.slice(0,5).join(', ')}</p>
          <button className="primary" onClick={toggle}>{marked?<BookmarkCheck/>:<Bookmark/>}{marked?'Remove from saved':'Save paper'}</button>
          <a href={current.url} target="_blank" rel="noreferrer">Open source <ArrowUpRight/></a>
          <h3>{evaluation?'Evidence from Pass '+evaluation.pass:'Evidence from this run'}</h3>
          {objectives.map(objective=><details className="evidence-objective" open key={objective}>
            <summary>{objective}</summary>
            {findings.filter(item=>item.objective===objective).map(item=><div className="paper-finding" key={item.key}>
              {item.requirement && <p className="paper-requirement">{item.requirement.need}</p>}
              <EvidenceCard item={item} showProvenance/>
              {item.requirement && openEvidence && <button className="evidence-jump" type="button" onClick={()=>openEvidence(item)}>
                Inspect {item.key} in Evidence <ArrowUpRight aria-hidden="true"/>
              </button>}
            </div>)}
          </details>)}
          {!findings.length && <p>{evaluation?'No findings cited from this paper in this pass.':'Evidence appears after an evaluation.'}</p>}
          {current.text && <><h3>{current.kind}</h3><p>{current.text}</p></>}
          {seeds.has(current.url) && <button className="expand" onClick={()=>toggleReferences(current)} aria-pressed={showingReferences}>
            {showingReferences?'Clear reference highlight':'Highlight references'}
          </button>}
          {id && !expanded[current.url] && <button className="expand" onClick={()=>discover(current,true)} disabled={loading}>{loading?'Loading…':'Find related papers'}</button>}
          {notice && <p role="status">{notice}</p>}
          {showingReferences && !loading && !notice && !edges.some(([from])=>from===current.url) &&
            <p role="status">No references available for this source.</p>}
          {['References','Cited by'].map((name,i)=>{
            const related = papers.filter(p=>edges.some(edge=>edge[i]===current.url && edge[1-i]===p.url))
            return related.length>0 && <div key={name}><h3>{name} in Explore · {related.length}</h3>
              {related.map(p=><button className="related" key={p.url} onClick={()=>{search('');filterSaved(false);pick(p)}}>{p.title}</button>)}</div>
          })}
        </div>
      </div>
    </>}
  </div>
}
