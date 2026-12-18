import React, {useEffect, useMemo, useRef, useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Workflow, Plus, Play, Send, Activity, GitFork, CheckCircle2, FileText, ScanSearch, ArrowUpRight, AlertTriangle, Loader, Search, BookOpen, MessageSquare, PanelLeftClose, PanelLeftOpen, ChevronDown, FlaskConical, Radio} from 'lucide-react'
import Graph, {nodes} from './Graph'
import Discovery from './Discovery'
import {evaluationSnapshots, hydrateEvidencePasses, isResearchTurn} from './Evidence'
import EvidenceWorkspace from './EvidenceWorkspace'
import ConversationReport from './ConversationReport'
import {demoPlayback, hostedDemo, playDemoEvents} from './demoPlayback'
import {questions as demoSteps} from '../../backend/demo_fixture.json'
import './style.css'

const questions = demoSteps.map(step=>step.text)
const nextDemoQuestion = history=>questions.find(question=>!history.some(
  turn=>turn.question===question && !turn.clarification)) || ''

const modes = [
  {value:'demo',label:'Demo mode',description:'Recorded walkthrough',Icon:FlaskConical},
  {value:'live',label:'Live mode',description:'Search live sources',Icon:Radio},
]

function ModeMenu({mode,disabled,onChange}){
  const [open,setOpen] = useState(false)
  const root = useRef(null)
  const trigger = useRef(null)
  const choices = useRef([])
  const index = modes.findIndex(item=>item.value===mode)
  const {label,Icon} = modes[index]
  const expanded = open && !disabled

  useEffect(()=>{
    if(!expanded) return
    choices.current[index]?.focus()
    const dismiss = event=>{
      if(!root.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown',dismiss)
    return ()=>document.removeEventListener('pointerdown',dismiss)
  },[expanded,index])

  function keys(event){
    if(!expanded && ['ArrowDown','ArrowUp'].includes(event.key)){
      event.preventDefault()
      setOpen(true)
      return
    }
    if(!expanded) return
    if(event.key==='Escape'){
      event.preventDefault()
      setOpen(false)
      trigger.current?.focus()
      return
    }
    const current = choices.current.indexOf(document.activeElement)
    const last = modes.length-1
    const next = {ArrowDown:(current+1)%modes.length,ArrowUp:current<=0?last:current-1,Home:0,End:last}[event.key]
    if(next!==undefined){
      event.preventDefault()
      choices.current[next]?.focus()
    }
  }

  return <div className={'mode-select '+mode} ref={root} onKeyDown={keys}
    onBlur={event=>{if(!event.currentTarget.contains(event.relatedTarget)) setOpen(false)}}>
    <button type="button" className="mode-trigger" ref={trigger} disabled={disabled}
      aria-label={'Mode: '+label} aria-haspopup="menu" aria-expanded={expanded}
      aria-controls="research-mode-menu" onClick={()=>setOpen(!expanded)}>
      <Icon aria-hidden="true"/><span>{label}</span><ChevronDown className="mode-chevron" aria-hidden="true"/>
    </button>
    <div id="research-mode-menu" className="mode-options" role="menu" aria-label="Research mode" hidden={!expanded}>
      {modes.map(({value,label,description,Icon},position)=><button key={value} type="button"
        role="menuitemradio" aria-checked={value===mode} tabIndex={-1}
        ref={element=>{choices.current[position]=element}} onClick={()=>{
          setOpen(false)
          trigger.current?.focus()
          if(value!==mode) onChange(value)
        }}>
        <Icon aria-hidden="true"/>
        <span><strong>{label}</strong><small>{description}</small></span>
        {value===mode && <CheckCircle2 className="mode-check" aria-hidden="true"/>}
      </button>)}
    </div>
  </div>
}

const activityMessages = {
  Running: ['Starting research', 'Waiting for the workflow'],
  Planning: ['Planning your research', 'Reviewing the question', 'Preparing search terms'],
  'Collecting sources': ['Looking for relevant sources', 'Searching for papers', 'Gathering evidence'],
  'Assessing evidence': ['Reading source excerpts', 'Checking which claims the sources support', 'Looking for gaps in the evidence'],
  'Writing report': ['Organizing the findings', 'Adding citations'],
}

function ResearchActivity({phase, tool}) {
  const [index,setIndex] = useState(0)
  const messages = tool
    ? ['Searching '+tool, 'Waiting for '+tool+' results']
    : activityMessages[phase] || activityMessages.Running
  useEffect(()=>{
    const timer = window.setInterval(()=>setIndex(previous=>{
      const shift = 1 + Math.floor(Math.random() * (messages.length - 1))
      return (previous + shift) % messages.length
    }), 2400)
    return ()=>window.clearInterval(timer)
  },[messages.length])
  return <div className="research-activity">
    <span role="status" className="sr-only">{tool?'Searching '+tool:phase}</span>
    <span aria-hidden="true" className="activity-dots"><i/><i/><i/></span>
    <span aria-hidden="true">{messages[index % messages.length]}…</span>
  </div>
}

function Report({events=[], text}) {
  const report = text ?? events.find(e=>e.type==='run_completed')?.report
  if(!report) return <p>The brief will appear when the run completes.</p>
  const lines = report.split('\n')
  const sourceLine = /^\[(\d+)\] (.+) - (https?:\/\/\S+)$/
  const citations = new Map()
  for(const line of lines){
    const match = line.match(sourceLine)
    if(!match) continue
    const [,number,title,url] = match
    citations.set(title.startsWith('PDF p. ')?number+', '+title:number,url)
  }
  const linkedText = line=>line.split(/(\[\d+(?:, PDF p\. \d+)?\])/g).map((part,i)=>{
    const url = part.startsWith('[') && citations.get(part.slice(1,-1))
    return url ? <a className="inline-citation" key={i} href={url} target="_blank" rel="noreferrer">{part}</a> : part
  })
  return <article className="research-report">{lines.map((line,i)=>{
    const link = line.match(sourceLine)
    if(link) return <a key={i} href={link[3]} target="_blank" rel="noreferrer">[{link[1]}] {link[2]} <ArrowUpRight/></a>
    if(!line) return null
    if(line==='Research brief') return <h2 key={i}>{line}</h2>
    if(['Answer','Supporting findings','Sources','Search notes','Insufficient evidence after two passes:'].includes(line)){
      return <h3 key={i}>{line==='Insufficient evidence after two passes:'?'Evidence gaps':line}</h3>
    }
    if(line.startsWith('## ')) return <h4 key={i}>{line.slice(3)}</h4>
    if(line.startsWith('- ')) return <p className="report-bullet" key={i}>{linkedText(line.slice(2))}</p>
    return <p key={i}>{linkedText(line)}</p>
  })}</article>
}

function Conversation({turns, pending, busy, runningLabel, activeTool, scope, mode}) {
  const log = useRef(null)
  useEffect(()=>{
    log.current.scrollTop = log.current.scrollHeight
  },[turns,pending])
  return <div className="content conversation" ref={log} role="log" aria-label="Conversation">
    {!turns.length && !pending && <div className="chat-empty">
      <div className="chat-empty-icon"><Search aria-hidden="true"/></div>
      <h2>{mode==='demo'?'Start a demo run':'What would you like to research?'}</h2>
      <p>{mode==='demo'?'Choose a demo question below to watch the workflow and read the cited answer.':'Ask a research question below. This thread keeps the context for your follow-ups.'}</p>
    </div>}
    {turns.map((turn,index)=><div className="chat-turn" key={index}>
      <div className="chat-question">{turn.question}</div>
      <div className="chat-answer"><Report text={turn.report}/></div>
    </div>)}
    {pending && <div className="chat-turn">
      <div className="chat-question">{pending}</div>
      {busy && scope && <p><strong>Research scope</strong> {scope}</p>}
      {busy?<ResearchActivity key={activeTool || runningLabel} phase={runningLabel} tool={activeTool}/>:
        <p>Run interrupted. You can resend your question.</p>}
    </div>}
  </div>
}

function Inspector({events,selected,pass,setPass,openEvidence}) {
  const [title,Icon] = nodes[selected]
  const repeat = ['researcher','evaluator'].includes(selected)
  const entries = events.filter(e=>e.node===selected)
  const passes = entries.filter(e=>e.type==='node_started').map(e=>e.pass)
  const active = pass || passes.at(-1)
  const current = entries.filter(e=>!repeat || e.pass===active)
  const output = current.find(e=>e.type==='node_completed')?.output
  if(selected==='responder') return <>
    <div className={'heading '+selected}><span className="icon"><Icon/></span><h2>{title}</h2></div>
    <h3>Response</h3>
    <p>{output ? (events.some(e=>e.node==='evaluator')?'Report assembled from the final evaluation.':'Reply from the Planner.') : 'Waiting for the response.'}</p>
    {output && <Report events={events}/>}
  </>
  return <>
    <div className={'heading '+selected}><span className="icon"><Icon/></span><h2>{title}</h2></div>
    {repeat && passes.length>0 && <div className="switch flex">{passes.map(n=>
      <button key={n} aria-pressed={n===active} onClick={()=>setPass(n)}>Pass {n}</button>)}</div>}
    {!output && <p>{current.some(e=>e.type==='node_failed')?'Step failed.':current.length?'Working…':'Waiting for this step.'}</p>}
    {output && selected==='planner' && <>
      <h3>User message</h3><p>{events[0].question}</p>
      {output.intent && <p>{output.intent==='CONTEXT_FOLLOWUP'?'Follow-up on existing evidence':output.intent==='CHAT'?'Direct reply':output.intent==='CLARIFY'?'Clarification needed':'Research'}</p>}
      {output.clarification ? <><h3>Clarifying question</h3><p>{output.clarification}</p></> : output.direct_answer ? <Report text={output.direct_answer}/> : <>
        {output.scope && <><h3>Research scope</h3><p>{output.scope}</p></>}
        {output.research_context && <p>{output.research_context}</p>}
        <h3>Objectives</h3>{output.objectives.map(o=><section key={o}>
          <strong>{o}</strong>
          {(output.requirements || []).filter(item=>item.objective===o).map(item=>
            <p key={item.id}>{item.need}</p>)}
        </section>)}
        <h3>Search query</h3><p>{output.query}</p>
      </>}
    </>}
    {output && selected==='researcher' && <>
      <h3>Search query</h3><p>{current.find(e=>e.tool)?.query}</p>
      {current.filter(e=>e.outcome).map(e=><p key={e.tool}>{e.tool} · {e.outcome} · {e.duration}s</p>)}
      <h3>Collected sources</h3>
      {output.sources.map(s=><details key={s.url}><summary>{s.title}</summary>
        <p>{s.text || (s.pdf_passages?.length?'':'Metadata only')}</p>
        {s.pdf_passages?.map(page=><p key={page.page}><strong>PDF page {page.page}</strong><br/>{page.text}</p>)}
        <a href={s.url} target="_blank" rel="noreferrer">Open source <ArrowUpRight/></a></details>)}
    </>}
    {output && selected==='evaluator' && <>
      <h3>Evidence coverage</h3>
      <p>{output.assessments?.length
        ? output.assessments.filter(item=>item.coverage==='covered').length+' of '+output.assessments.length+' requirements supported.'
        : output.gaps.length+' objectives need more evidence.'}</p>
      <button type="button" className="evidence-jump" onClick={()=>openEvidence(active)}>Open in Evidence <ArrowUpRight aria-hidden="true"/></button>
    </>}
  </>
}

function ChatHistory({conversations, disabled, historyError, openConversation}){
  const [query,setQuery] = useState('')
  const [expanded,setExpanded] = useState(false)
  const results = conversations.filter(item=>item.title.toLowerCase().includes(query.trim().toLowerCase()))
  function open(item){
    setExpanded(false)
    setQuery('')
    openConversation(item)
  }
  return <div className="question-history" onBlur={e=>{
    if(!e.currentTarget.contains(e.relatedTarget)) setExpanded(false)
  }} onKeyDown={e=>{
    if(e.key==='Escape') setExpanded(false)
  }}>
    <label className="history-search">
      <Search aria-hidden="true"/>
      <input type="search" aria-label="Chat history" placeholder="Search chat history"
        value={query} disabled={disabled} onFocus={()=>setExpanded(true)}
        onChange={e=>{setQuery(e.target.value);setExpanded(true)}}
        onKeyDown={e=>{
          if(e.key==='Enter' && results.length){
            e.preventDefault()
            open(results[0])
          }
        }}/>
    </label>
    {expanded && !disabled && <div className="history-results" aria-label="Matching conversations">
      {results.map(item=><button type="button" key={item.thread_id} onClick={()=>open(item)}>{item.title}</button>)}
      {!results.length && <p>{historyError?'Chat history unavailable.':query.trim()?'No matching conversations.':'No saved conversations yet.'}</p>}
    </div>}
  </div>
}

function App(){
  const [view,setView] = useState('workflow')
  const [railCollapsed,setRailCollapsed] = useState(()=>{
    try {return localStorage.getItem('researchflow.railCollapsed')==='true'} catch {return false}
  })
  const [mode,setMode] = useState('demo')
  const [liveModel,setLiveModel] = useState('')
  const [thread,setThread] = useState('')
  const [question,setQuestion] = useState(questions[0])
  const [fail,setFail] = useState('')
  const [events,setEvents] = useState([])
  const [turns,setTurns] = useState([])
  const [reports,setReports] = useState({})
  const [conversations,setConversations] = useState([])
  const [opening,setOpening] = useState(false)
  const [historyError,setHistoryError] = useState(false)
  const [busy,setBusy] = useState(false)
  const [error,setError] = useState('')
  const [selected,setSelected] = useState('evaluator')
  const [pass,setPass] = useState(0)
  const [panel,setPanel] = useState('chat')
  const [evidenceRequest,setEvidenceRequest] = useState({turn:null})
  const [archive,setArchive] = useState(null)
  const [evidenceSelection,setEvidenceSelection] = useState({})
  const [paperFocus,setPaperFocus] = useState(null)
  const stream = useRef(null)
  const composer = useRef(null)
  const liveSetupDialog = useRef(null)
  const reportKey = mode+':'+thread
  const complete = events.at(-1)?.type==='run_completed'
  const evidenceTurn = evidenceRequest.turn
  const snapshots = useMemo(()=>evaluationSnapshots(events),[events])
  const archivedSnapshots = useMemo(()=>hydrateEvidencePasses(archive?.evidence?.passes),[archive])
  const activeSnapshots = evidenceTurn===null ? snapshots : archivedSnapshots
  const paperEvaluation = activeSnapshots.find(item=>item.pass===evidenceSelection.pass) || activeSnapshots.at(-1)
  const scope = events.find(e=>e.node==='planner' && e.type==='node_completed')?.output.scope
  const calls = events.filter(e=>e.type==='tool_started').map(start=>{
    const result = events.find(e=>e.outcome && e.tool===start.tool && e.pass===start.pass)
    return result || start
  })
  const activeNode = events.findLast(e=>e.type.startsWith('node_'))
  const activeTool = calls.findLast(e=>e.type==='tool_started')?.tool
  const runningLabel = activeNode?.type==='node_started'
    ? {planner:'Planning', researcher:'Collecting sources', evaluator:'Assessing evidence', responder:'Writing report'}[activeNode.node]
    : 'Running'
  function toggleRail(){
    const collapsed = !railCollapsed
    setRailCollapsed(collapsed)
    try {localStorage.setItem('researchflow.railCollapsed',String(collapsed))} catch {}
  }
  function choose(id){
    setSelected(id)
    setPass(0)
    setPanel('inspector')
  }
  function reset(next){
    setView('workflow')
    setMode(next)
    setQuestion(next==='demo'?questions[0]:'')
    setFail('')
    setThread('')
    setEvents([])
    setTurns([])
    selectEvidenceTurn(null)
    setError('')
    choose('planner')
    setPanel('chat')
  }
  async function switchMode(next){
    if(next!=='live'){
      reset(next)
      return
    }
    setOpening(true)
    setError('')
    try{
      const response = await fetch('/runs/model')
      if(!response.ok) throw new Error('Live mode status unavailable')
      const config = await response.json()
      if(config.configured===false){
        liveSetupDialog.current?.showModal()
        return
      }
      setLiveModel(config.model)
      reset('live')
    } catch {
      setError('Could not check Live mode. Check that the local server is running.')
    } finally {
      setOpening(false)
    }
  }
  function selectEvidenceTurn(index){
    setEvidenceRequest({turn:index})
    setArchive(null)
    setEvidenceSelection({})
    setPaperFocus(null)
  }
  function openCurrentEvidence(number){
    selectEvidenceTurn(null)
    setEvidenceSelection({pass:number})
    setView('evidence')
  }
  function openPaper(source){
    setPaperFocus({...source})
    setView('discover')
  }
  function openPaperEvidence(item){
    setEvidenceSelection({pass:paperEvaluation?.pass,requirementId:item.requirement?.id,evidenceKey:item.key})
    setView('evidence')
  }
  async function generateReport(){
    if(!thread || !turns.length || busy || opening || reports[reportKey]?.pending) return
    const update = patch=>setReports(previous=>({
      ...previous,[reportKey]:{...previous[reportKey],...patch},
    }))
    update({pending:true,error:''})
    try {
      if(hostedDemo){
        const {reports: recorded} = await demoPlayback()
        update({document:recorded[turns.length],pending:false})
        return
      }
      const response = await fetch('/runs/conversations/'+mode+'/'+encodeURIComponent(thread)+'/report',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({turn_count:turns.length}),
      })
      const document = await response.json()
      if(!response.ok) throw new Error(typeof document.detail==='string'?document.detail:'Could not generate the report.')
      update({document,pending:false})
    } catch(error) {
      update({pending:false,error:error.message || 'Could not generate the report.'})
    }
  }
  async function openConversation({mode: nextMode,thread_id: id}){
    setOpening(true)
    setError('')
    try{
      const response = await fetch('/runs/conversations/'+nextMode+'/'+encodeURIComponent(id))
      if(!response.ok) throw new Error('Could not open this conversation.')
      const {turns: history} = await response.json()
      reset(nextMode)
      setThread(id)
      setQuestion(nextMode==='demo'?nextDemoQuestion(history):'')
      setTurns(history.map(turn=>({...turn,report:turn.answer})))
      const latestResearch = history.findLastIndex(isResearchTurn)
      selectEvidenceTurn(latestResearch<0?null:latestResearch)
    } catch {
      setError('Could not open this conversation.')
    } finally {
      setOpening(false)
    }
  }
  async function run(){
    if(busy || opening || !question.trim()) return
    setBusy(true)
    setEvents([])
    selectEvidenceTurn(null)
    setError('')
    choose('evaluator')
    setPanel('chat')
    try {
      let source
      if(hostedDemo){
        const {steps} = await demoPlayback()
        setThread(thread || crypto.randomUUID())
        source = playDemoEvents(steps[questions.indexOf(question)].events,crypto.randomUUID())
      } else {
        const response = await fetch('/runs',{method:'POST',headers:{'Content-Type':'application/json'},
          body:JSON.stringify({mode,thread_id:thread || undefined,question,fail:fail || undefined})})
        const data = await response.json()
        if(!response.ok) throw Error(typeof data.detail==='string'?data.detail:'Check your question and thread ID.')
        setThread(data.thread_id)
        source = new EventSource(mode==='demo'?data.events+'?playback=true':data.events)
      }
      stream.current = source
      source.onopen = ()=>setError('')
      source.onmessage = message=>{
        const e = JSON.parse(message.data)
        setEvents(previous=>[...previous,e])
        if(e.type==='run_completed' || e.type==='run_failed'){
          source.close()
          setBusy(false)
          if(e.type==='run_failed'){
            const stage = nodes[e.node]?.[0] || 'Research'
            setError(e.error==='APITimeoutError'
              ? stage+': DeepSeek took too long to respond. You can resend your question.'
              : stage+' failed: '+e.error+(e.status?' (HTTP '+e.status+')':''))
          }
          else {
            const completedTurns = [...turns,{question,report:e.report,clarification:e.clarification,intent:e.intent}]
            setTurns(completedTurns)
            if(!isResearchTurn(e)){
              const latestResearch = turns.findLastIndex(isResearchTurn)
              if(latestResearch>=0) selectEvidenceTurn(latestResearch)
            }
            setQuestion(mode==='demo'?nextDemoQuestion(completedTurns):'')
          }
        }
      }
      source.onerror = ()=>{
        if(source.readyState===EventSource.CLOSED){
          setBusy(false)
          setError('Run stream unavailable. Check the API server.')
        } else setError('Connection interrupted. Reconnecting…')
      }
    } catch(err){
      setError(err instanceof SyntaxError?'Start the FastAPI server on port 8000.':err.message)
      setBusy(false)
    }
  }
  useEffect(()=>()=>stream.current?.close(),[])
  useEffect(()=>{
    if(evidenceTurn===null || !thread) return
    const controller = new AbortController()
    if(hostedDemo){
      demoPlayback().then(({steps})=>{
        const step = questions.indexOf(turns[evidenceTurn]?.question)
        if(!controller.signal.aborted) setArchive({evidence:steps[step]?.evidence})
      }).catch(()=>{
        if(!controller.signal.aborted) setArchive({error:'Could not load recorded evidence.'})
      })
      return ()=>controller.abort()
    }
    fetch('/runs/conversations/'+mode+'/'+encodeURIComponent(thread)+'?evidence_turn='+evidenceTurn,
      {signal:controller.signal})
      .then(response=>{
        if(!response.ok) throw new Error('Saved evidence unavailable')
        return response.json()
      })
      .then(({evidence})=>{if(!controller.signal.aborted) setArchive({evidence})})
      .catch(()=>{
        if(!controller.signal.aborted) setArchive({error:'Could not load evidence for this turn.'})
      })
    return ()=>controller.abort()
  },[mode,thread,evidenceRequest])
  useEffect(()=>{
    if(hostedDemo) return
    const controller = new AbortController()
    fetch('/runs/conversations',{signal:controller.signal})
      .then(response=>{
        if(!response.ok) throw new Error('History unavailable')
        return response.json()
      })
      .then(history=>{setConversations(history.filter(item=>item.mode==='live'));setHistoryError(false)})
      .catch(error=>{if(error.name!=='AbortError') setHistoryError(true)})
    return ()=>controller.abort()
  },[complete])
  useEffect(()=>{
    if(mode!=='live' || liveModel) return
    const controller = new AbortController()
    fetch('/runs/model',{signal:controller.signal})
      .then(response=>response.ok?response.json():null)
      .then(config=>setLiveModel(config?.model || ''))
      .catch(()=>{})
    return ()=>controller.abort()
  },[mode,liveModel])
  useEffect(()=>{
    if(mode==='live' && !busy && !opening && view==='workflow' && panel==='chat') composer.current?.focus()
  },[mode,busy,opening,view,panel])
  return <>
    <header><div className="wrap flex items-center justify-between">
      <div className="brand"><Workflow/>ResearchFlow</div>
      <div className="header-actions">
        {hostedDemo ? <span className="workspace-status">Demo mode</span>
          : <ModeMenu mode={mode} disabled={busy || opening} onChange={switchMode}/>}
        <button className="new-conversation" aria-label="New conversation" title="New conversation"
          disabled={busy || opening} onClick={()=>reset(mode)}>
          <Plus aria-hidden="true"/><span>New conversation</span>
        </button>
      </div>
    </div></header>
    <dialog ref={liveSetupDialog} className="live-setup-dialog" aria-labelledby="live-setup-title" aria-describedby="live-setup-message">
      <span className="live-setup-icon"><Radio aria-hidden="true"/></span>
      <h2 id="live-setup-title">Live mode needs API keys</h2>
      <p id="live-setup-message">Set up DeepSeek and Tavily to run live research. Use Demo mode to try the full walkthrough without API keys.</p>
      <form method="dialog"><button type="submit" className="primary">Back to Demo mode</button></form>
    </dialog>
    <div className={'app-shell'+(railCollapsed?' rail-collapsed':'')}>
    <nav className="views workspace-rail" aria-label="ResearchFlow views">
      <button type="button" className="rail-toggle" aria-label={railCollapsed?'Expand sidebar':'Collapse sidebar'}
        title={railCollapsed?'Expand sidebar':'Collapse sidebar'} aria-expanded={!railCollapsed}
        aria-controls="workspace-view-links" onClick={toggleRail}>
        {railCollapsed?<PanelLeftOpen aria-hidden="true"/>:<PanelLeftClose aria-hidden="true"/>}
      </button>
      <div className="rail-links" id="workspace-view-links">
        <button type="button" aria-label="Agent workflow" title="Agent workflow" aria-pressed={view==='workflow'} onClick={()=>setView('workflow')}><GitFork aria-hidden="true"/><span>Workflow</span></button>
        <button type="button" aria-label="Evidence" title="Evidence" aria-pressed={view==='evidence'} onClick={()=>setView('evidence')}><BookOpen aria-hidden="true"/><span>Evidence</span></button>
        <button type="button" aria-label="Discover" title="Discover" aria-pressed={view==='discover'} onClick={()=>setView('discover')}><ScanSearch aria-hidden="true"/><span>Discover</span></button>
        <button type="button" aria-label="Report" title="Report" aria-pressed={view==='report'} onClick={()=>setView('report')}><FileText aria-hidden="true"/><span>Report</span></button>
      </div>
    </nav>
    <main className="wrap workspace-main">
      <div className="workspace-heading">
        <h1>{{workflow:'Research workspace',evidence:'Evidence workspace',discover:'Discover papers',report:'Conversation report'}[view]}</h1>
        {!hostedDemo && <ChatHistory conversations={conversations} disabled={busy || opening} historyError={historyError}
          openConversation={openConversation}/>}
      </div>
      {error && <p role="alert">{error}</p>}
      {view==='report' && <ConversationReport key={reportKey} turns={turns} busy={busy} mode={mode}
        generation={reports[reportKey]} onGenerate={generateReport} canGenerate={Boolean(thread) && !busy && !opening}
        onWorkflow={()=>setView('workflow')}/>}
      {view==='evidence' && <EvidenceWorkspace snapshots={activeSnapshots}
        status={evidenceTurn!==null || complete?'Completed':busy?'Research in progress':error?'Interrupted':'Ready'}
        scope={evidenceTurn!==null?(archive?.evidence?.scope || turns[evidenceTurn]?.question):scope || events[0]?.question}
        turns={turns} turn={evidenceTurn} onTurn={selectEvidenceTurn} selection={evidenceSelection}
        onSelect={setEvidenceSelection} onDiscover={openPaper}
        notice={evidenceTurn!==null?(!archive?'Loading saved evidence…':archive.error ||
          (!archive.evidence?'No detailed evidence was saved for this turn. Its answer is available in Chat.':'')):
          busy && !snapshots.length?'Waiting for the first evaluation…':''}/>}
      <div hidden={view!=='discover'}><Discovery key={thread+'/'+(evidenceTurn ?? events[0]?.run_id ?? '')}
        events={evidenceTurn===null?events:[]} evaluation={paperEvaluation} focusSource={paperFocus}
        openEvidence={openPaperEvidence} offline={hostedDemo}/></div>
      {view==='workflow' && <div className="workspace">
        <div className="left">
          <div className="panel workflow-panel">
            <div className="bar"><GitFork/>Workflow
              <span role="status" className={'badge '+(complete?'ok':'')}>
                {busy && <Loader className="spinning" aria-hidden="true"/>}
                {complete?'Completed':busy?runningLabel:error?'Interrupted':'Ready'}
              </span>
            </div>
            {events[0] && <div className="question">{scope || events[0].question}</div>}
            <Graph events={events} selected={selected} choose={choose}/>
          </div>
          <div className="panel">
            <div className="bar"><Activity/>Tool activity <span className="ml-auto text-xs font-normal">{calls.length} calls</span></div>
            {!calls.length && <p className="p-5">{busy?'Waiting for search tools…':'Run research to see tool activity.'}</p>}
            {calls.map(e=><button className="call" key={e.sequence} title={e.query} onClick={()=>{choose('researcher');setPass(e.pass)}}>
              {e.type==='tool_started'?<Loader className="spinning"/>:e.type==='tool_failed'?<AlertTriangle className="gap"/>:<CheckCircle2/>}
              {e.tool}<span>Pass {e.pass}</span><span>{e.outcome || 'Searching…'}</span><span>{e.duration!=null?e.duration+'s':''}</span></button>)}
          </div>
        </div>
        <aside className="panel conversation-panel">
          <div className="tabs flex">
            <button type="button" aria-pressed={panel==='chat'} onClick={()=>setPanel('chat')}><MessageSquare aria-hidden="true"/> Chat</button>
            <button type="button" onClick={()=>setView('evidence')}><BookOpen aria-hidden="true"/> Evidence</button>
            <button type="button" onClick={()=>setView('discover')}><ScanSearch aria-hidden="true"/> Discover</button>
            <button type="button" onClick={()=>setView('report')}><FileText aria-hidden="true"/> Report</button>
          </div>
          {panel==='chat' ? <Conversation turns={turns} pending={!complete && (events[0]?.question || (busy && question))}
            busy={busy} runningLabel={runningLabel} activeTool={activeTool} scope={scope} mode={mode}/> :
            <div className="content" key={panel+selected+(selected==='researcher'?pass:'')}>
              <Inspector {...{events,selected,pass,setPass}} openEvidence={openCurrentEvidence}/>
            </div>}
          {(panel==='chat' || mode==='demo') && <form className={'chat-composer '+(mode==='demo'?'demo-composer':'')}
            onSubmit={e=>{e.preventDefault();run()}}>
            {mode==='demo'?<label className="demo-question">Demo question<select aria-label="Demo question" disabled={busy} value={question} onChange={e=>setQuestion(e.target.value)}>
              <option value="" disabled>Demo complete</option>
              {demoSteps.map((step,index)=><option key={step.text} value={step.text}
                disabled={(hostedDemo && step.text!==nextDemoQuestion(turns)) ||
                  (index>0 && !turns.some(turn=>turn.question===questions[index-1] && !turn.clarification))}>
                {index+1}. {step.label}
              </option>)}
            </select></label>:<input ref={composer} disabled={busy}
              placeholder={turns.at(-1)?.clarification?'Reply to ResearchFlow…':turns.length?'Ask a follow-up…':'Ask a research question…'}
              value={question} maxLength={4000}
              onChange={e=>setQuestion(e.target.value)} aria-label="Research question"/>}
            {mode==='demo' && !hostedDemo && <details className="demo-scenario">
              <summary>Simulate a tool failure{fail?' (on)':''}</summary>
              <select className="scenario" disabled={busy} value={fail} onChange={e=>setFail(e.target.value)} aria-label="Tool scenario">
                <option value="">No simulated failure</option><option value="papers">OpenAlex timeout</option>
                <option value="web">Tavily timeout</option><option value="both">Both time out</option>
              </select>
            </details>}
            <button className="primary" disabled={busy || opening || !question.trim()}>
              {busy?<Loader className="spinning"/>:mode==='demo'?<Play/>:<Send/>}
              {busy?'Running…':mode==='live'?'Send':question===questions[2]?'Ask follow-up':'Run research'}
            </button>
          </form>}
          {!hostedDemo && (mode==='demo' ? <div className="live-prompt">
            <button type="button" disabled={busy || opening} onClick={()=>switchMode('live')}>
              Switch to Live mode <ArrowUpRight aria-hidden="true"/>
            </button>
          </div> : <div className="model-label">{liveModel || 'DeepSeek'}</div>)}
        </aside>
      </div>}
    </main>
    </div>
  </>
}
createRoot(document.getElementById('root')).render(<App/>)
