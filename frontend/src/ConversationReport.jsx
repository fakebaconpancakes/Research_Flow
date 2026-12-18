import React, {useMemo, useState} from 'react'
import {ArrowUpRight, FileText, Loader, Printer} from 'lucide-react'
import {isResearchTurn} from './Evidence'
import ReportPreview from './ReportPreview'
import './conversation-report.css'

const sourceLine = /^\[(\d+)\] (.+) - (https?:\/\/\S+)$/
const citationPattern = /\[(\d+)(?:, PDF p\. (\d+))?\]/g

function consolidate(turns) {
  const bibliography = new Map()
  const links = new Map()
  const sections = []
  let pending = null

  for (const turn of turns) {
    if (turn.clarification) {
      pending = turn.question
      continue
    }
    if (!isResearchTurn(turn)) continue
    const report = turn.report || turn.answer
    if (!report?.trim()) continue
    const scope = pending ? [pending, turn.question] : [turn.question]
    pending = null
    const lines = report.split('\n').map(line => line.trim()).filter(Boolean)
    const entries = lines.map(line => line.match(sourceLine)).filter(Boolean)
    const local = new Map()
    for (const [, number, title, url] of entries) {
      if (/^PDF p\. \d+$/.test(title)) continue
      const address = url.split('#')[0]
      if (!bibliography.has(address)) {
        bibliography.set(address, {number:bibliography.size+1,title,url,pages:new Map()})
      }
      const source = bibliography.get(address)
      local.set(number,source.number)
      links.set('['+source.number+']',source.url)
    }
    for (const [, number, title, url] of entries) {
      const page = title.match(/^PDF p\. (\d+)$/)?.[1]
      if (!page) continue
      const address = url.split('#')[0]
      const source = [...bibliography.values()].find(item => item.number===local.get(number)) ||
        bibliography.get(address) || {number:bibliography.size+1,title:'Paper PDF',url:address,pages:new Map()}
      if (!local.has(number) && !bibliography.has(address)) bibliography.set(address,source)
      local.set(number,source.number)
      links.set('['+source.number+']',source.url)
      links.set('['+source.number+', PDF p. '+page+']',url)
      source.pages.set(page,url)
    }

    const section = {scope,answer:[],findings:[],gaps:[],notes:[]}
    const used = new Set()
    let group = 'findings'
    let heading = ''
    for (const line of lines) {
      if (line==='Research brief' || sourceLine.test(line)) continue
      if (line==='Answer') {group='answer';continue}
      if (line==='Supporting findings') {group='findings';continue}
      if (line==='Sources') break
      if (line.startsWith('Insufficient evidence after') || line==='Evidence gaps') {
        group='gaps'
        const detail = line.includes(':') ? line.slice(line.indexOf(':')+1).trim() : ''
        if (detail) section.gaps.push({text:detail})
        continue
      }
      if (line==='Search notes') {group='notes';continue}
      if (group==='findings' && line.startsWith('## ')) {heading=line.slice(3);continue}
      const text = line.replace(/^- /,'').replace(citationPattern,(token,number,page)=>{
        const index = local.get(number)
        if (!index) return ''
        const citation = '['+index+(page?', PDF p. '+page:'')+']'
        return links.has(citation) ? citation : '['+index+']'
      }).trim()
      if (!text || used.has(text)) continue
      used.add(text)
      section[group].push({text,heading:group==='findings'?heading:''})
    }
    sections.push(section)
  }

  const summary = [...new Set(sections.flatMap(section=>{
    const findings = section.answer.length ? section.answer : section.findings.slice(0,1)
    return findings.map(item=>item.text)
  }))]
  return {summary,sections,sources:[...bibliography.values()],links}
}

function CitationText({text,links}) {
  return text.split(/(\[\d+(?:, PDF p\. \d+)?\])/g).map((part,index)=>{
    const url = links.get(part)
    return url ? <a key={index} className="inline-citation" href={url} target="_blank" rel="noreferrer">{part}</a> : part
  })
}

function Findings({items,links}) {
  return items.map(({heading,text},i)=><React.Fragment key={i}>
    {heading && heading!==items[i-1]?.heading && <h4>{heading}</h4>}
    <p><CitationText text={text} links={links}/></p>
  </React.Fragment>)
}

function ExistingBrief({turns,busy,onWorkflow}) {
  const {summary,sections,sources,links} = useMemo(()=>consolidate(turns),[turns])
  if (!sections.length) return <div className="panel report-empty">
    <FileText aria-hidden="true"/>
    <h2>No completed research yet</h2>
    <p>{busy?'The report will appear when the first answer is ready.':'Run a question or reopen a saved conversation to build its report.'}</p>
    <button type="button" className="primary" onClick={onWorkflow}>Open Agent Workflow</button>
  </div>
  return <article className="conversation-report research-report" aria-label="Conversation research report">
    <div className="panel report-brief">
      <div className="report-metadata">
        <span>Research brief</span>
        <span>{sources.length} {sources.length===1?'source':'sources'}</span>
        {busy && <span>Research in progress</span>}
      </div>
      <h2>{sections[0].scope[0]}</h2>
      <section className="report-summary">
        <h3>Executive summary</h3>
        {summary.map(text=><p key={text}><CitationText text={text} links={links}/></p>)}
        {!summary.length && <p>No findings were recorded for this conversation.</p>}
      </section>
    </div>
    <section className="panel report-findings">
      <h3>Research findings</h3>
      {sections.map((section,index)=><div className="report-topic" key={index}>
        <h4>{section.scope[0]}</h4>
        {section.scope.length>1 && <p className="report-scope"><strong>Scope clarified</strong> · {section.scope[1]}</p>}
        <Findings items={[...section.answer,...section.findings]} links={links}/>
      </div>)}
    </section>
    {sections.some(section=>section.gaps.length || section.notes.length) && <section className="panel report-findings">
      <h3>Evidence gaps and search notes</h3>
      {sections.filter(section=>section.gaps.length || section.notes.length).map((section,index)=><div className="report-topic" key={index}>
        <h4>{section.scope[0]}</h4>
        <Findings items={[...section.gaps,...section.notes]} links={links}/>
      </div>)}
    </section>}
    {sources.length>0 && <section className="panel report-findings">
      <h3>Sources</h3>
      <ol className="report-sources">{sources.map(source=><li key={source.number}>
        <span className="report-source-number">{source.number}</span>
        <div><a href={source.url} target="_blank" rel="noreferrer">{source.title} <ArrowUpRight aria-hidden="true"/></a>
          {source.pages.size>0 && <div className="report-pages">{[...source.pages].map(([page,url])=>
            <a key={page} href={url} target="_blank" rel="noreferrer">PDF page {page}</a>)}</div>}
        </div>
      </li>)}</ol>
    </section>}
  </article>
}

export default function ConversationReport({turns,busy,onWorkflow,mode,generation,onGenerate,canGenerate}) {
  const [showBrief,setShowBrief] = useState(false)
  const report = generation?.document
  const generatedVisible = report && !showBrief
  const hasResearch = turns.some(isResearchTurn)
  return <div className="report-workspace">
    {turns.length>0 && <div className="report-toolbar" aria-label="Report actions">
      {report && <button type="button" className="report-brief-toggle" onClick={()=>setShowBrief(!showBrief)}>
        {showBrief?'View generated report':hasResearch?'View original brief':'View saved conversation'}
      </button>}
      {(mode==='live' || hasResearch) && <button type="button" className="primary" disabled={!canGenerate || generation?.pending}
        onClick={()=>{setShowBrief(false);onGenerate()}}>
        {generation?.pending ? <><Loader className="spinning" aria-hidden="true"/> Generating report…</>
          : mode==='demo' ? 'Build demo report' : report ? 'Regenerate Report' : 'Generate Report'}
      </button>}
      <button type="button" onClick={()=>window.print()}><Printer aria-hidden="true"/> Print / Save as PDF</button>
    </div>}
    {generation?.pending && <p className="report-notice" role="status">Preparing your document…</p>}
    {generation?.error && <p className="report-notice" role="alert">{generation.error}</p>}
    {generatedVisible && report.turn_count!==turns.length &&
      <p className="report-notice" role="status">New messages were saved after this report was generated.</p>}
    <div className="report-print-content">
      {generatedVisible ? <ReportPreview report={report}/>
        : turns.length && !hasResearch ? <article className="report-document" aria-label="Saved conversation">
          <h2>Saved conversation</h2>
          {turns.map((turn,index)=><section key={index}>
            <h3>{turn.question}</h3><p className="report-transcript">{turn.report || turn.answer}</p>
          </section>)}
        </article> : <ExistingBrief {...{turns,busy,onWorkflow}}/>}
    </div>
  </div>
}
