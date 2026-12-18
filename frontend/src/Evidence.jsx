import React from 'react'
import {ArrowUpRight} from 'lucide-react'

export const coverageLabels = {covered:'Supported', partial:'Partial', missing:'Missing'}
export const relationLabels = {
  conflicting:'Conflicting results',
  incomparable:'Incomparable results',
  unknown:'Comparison unverified',
}

function doi(source) {
  const value = source?.doi || (/^https?:\/\/(?:dx\.)?doi\.org\//i.test(source?.url || '') ? source.url : '')
  return value.toLowerCase().replace(/^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)/,'').trim()
}

export function sameSource(first, second) {
  if(!first || !second) return false
  return Boolean((first.url && first.url===second.url) || (doi(first) && doi(first)===doi(second)))
}

export function evaluationSnapshots(events) {
  const plan = events.find(e=>e.node==='planner' && e.type==='node_completed')?.output
  return hydrateEvidencePasses(events.filter(e=>e.node==='evaluator' && e.type==='node_completed').map(event=>{
    const {pass,output} = event
    return {
      ...output, pass, objectives:plan?.objectives || [],
      sources:events.find(e=>e.node==='researcher' && e.pass===pass && e.type==='node_completed')?.output.sources || [],
      next_node:events.find(e=>e.node==='evaluator' && e.pass===pass && e.type==='route_selected')?.target,
      next_query:output.query,
      search_query:events.find(e=>e.node==='researcher' && e.pass===pass && e.type==='tool_started')?.query,
    }
  }))
}

export function hydrateEvidencePasses(passes=[]) {
  const seen = []
  const ordered = [...passes].sort((first,second)=>first.pass-second.pass)
  return ordered.map(snapshot=>{
    const {pass,sources,assessments=[],findings=[],objectives=[],gaps=[]} = snapshot
    const hasRequirements = assessments.length>0
    const requirements = hasRequirements ? assessments : objectives.map(objective=>({
      id:objective, objective, need:objective,
      coverage:gaps.includes(objective) ? (findings.some(item=>item.objective===objective)?'partial':'missing') : 'covered',
    }))
    const evidence = findings.map(finding=>{
      const requirement = requirements.find(item=>item.id===finding.requirement_id) ||
        requirements.find(item=>item.id===finding.objective)
      const source = sources[finding.source_id-1]
      const previous = seen.find(item=>item.requirement?.id===requirement?.id &&
        item.passage===finding.passage && (item.page || null)===(finding.page || null) && sameSource(item.source,source))
      const received = source ? ordered.find(item=>item.pass<=pass && item.sources.some(candidate=>
        sameSource(candidate,source) && (!finding.page || candidate.pdf_pages?.includes(finding.page) ||
          candidate.pdf_passages?.some(page=>page.page===finding.page))
      ))?.pass : null
      const item = {
        ...finding, requirement, source,
        key:previous?.key || 'E'+(seen.length+1),
        validated:previous?.validated || pass,
        retrieved:previous?.retrieved ?? received,
        change:previous ? (previous.claim===finding.claim && previous.status===finding.status?'Retained':'Revised')
          : (pass===2 && ordered[0].pass===1?'Added':null),
      }
      if(!previous) seen.push(item)
      return item
    })
    return {...snapshot,requirements,evidence,hasRequirements}
  })
}

export function EvidenceCard({item, onDiscover, showProvenance=false}) {
  const source = item.source
  const pdf = item.page && source?.pdf_url
  const url = pdf ? source.pdf_url.split('#')[0]+'#page='+item.page : source?.url
  return <div className="evidence-card">
    {showProvenance && <div className="evidence-card-meta">
      <span>Validated in Pass {item.validated}</span>
      {item.retrieved && item.retrieved!==item.validated && <span>Source retrieved in Pass {item.retrieved}</span>}
      {item.status==='partial' && <span>Partial evidence</span>}
    </div>}
    <strong className="evidence-claim">{item.claim}</strong>
    <blockquote>{item.passage}</blockquote>
    <div className="evidence-source">
      <strong>{source?.title || 'Source unavailable'}</strong>
      {(source?.year || item.page || source?.kind) && <span>
        {[source?.year,item.page?'PDF page '+item.page:source?.kind].filter(Boolean).join(' · ')}
      </span>}
    </div>
    <div className="evidence-card-actions">{url && /^https?:\/\//i.test(url) && <a href={url} target="_blank" rel="noreferrer">
      {pdf?'Open PDF page '+item.page:'Open source'} <ArrowUpRight aria-hidden="true"/>
    </a>}
    {source && onDiscover && <button type="button" onClick={()=>onDiscover(source)}>View in Discover</button>}
    </div>
  </div>
}

export function isResearchTurn(turn) {
  return !turn.clarification && (turn.intent ?? 'RESEARCH')==='RESEARCH'
}

