import React, {useEffect, useRef} from 'react'
import {BookOpen, ChevronDown, History} from 'lucide-react'
import {coverageLabels, relationLabels, EvidenceCard, isResearchTurn} from './Evidence'
import './evidence.css'

function Status({coverage}){
  return <span className={'requirement-status '+coverage}>{coverageLabels[coverage]}</span>
}

function Coverage({assessment,status,passCount}){
  const counts = {covered:0,partial:0,missing:0}
  for(const item of assessment.requirements) {
    if(item.coverage in counts) counts[item.coverage]++
  }
  return <section className="panel evidence-overview" aria-label="Research coverage">
    <div className="evidence-overview-heading">
      <h2>Research coverage</h2>
      <span className="workspace-status">{status} · {passCount} completed {passCount===1?'pass':'passes'}</span>
    </div>
    <div className="coverage-cards">
      {Object.entries(counts).map(([key,count])=><div className={'coverage-card '+key} key={key}>
        <strong>{count}</strong><span>{coverageLabels[key]}</span>
      </div>)}
    </div>
    <div className="coverage-track" role="img" aria-label={Object.entries(counts)
      .map(([key,count])=>count+' '+coverageLabels[key].toLowerCase()).join(', ')}>
      {Object.entries(counts).map(([key,count])=>count>0 && <span key={key} className={key} style={{flex:count}}/>)}
    </div>
    {!assessment.hasRequirements && <p>This saved assessment records coverage by objective.</p>}
  </section>
}

function ResearchHistory({first,second,onReview,onFinding}){
  if(!first || (!second && first.next_node!=='researcher')) return null
  const after = new Map(second?.requirements.map(item=>[item.id,item]))
  const hasGaps = first.requirements.some(item=>item.coverage!=='covered')
  const reviewed = first.requirements.filter(item=>{
    const result = after.get(item.id)
    return item.coverage!=='covered' || (result && (result.coverage!==item.coverage || result.relation!==item.relation))
  })
  const groups = ['Added','Retained','Revised'].map(change=>[
    change,second?.evidence.filter(item=>item.change===change) || [],
  ])
  const query = second?.search_query || first.next_query
  return <details className="panel evidence-history">
    <summary><History aria-hidden="true"/> Research history <ChevronDown aria-hidden="true"/></summary>
    <div className="history-content">
      {first.next_node==='researcher' && <p>{hasGaps
        ? 'The first assessment left evidence requirements unresolved, so the workflow requested a targeted search.'
        : 'The first assessment routed to an additional search.'}</p>}
      {reviewed.length>0 && <div>
        <h4>{second?'Requirement changes from Pass 1 to Pass 2':'Requirements needing more evidence'}</h4>
        <ul className="history-requirements">
        {reviewed.map(item=>{
          const result = after.get(item.id)
          return <li key={item.id}>
            <span>{item.need}</span>
            <div className="history-transition">
              <Status coverage={item.coverage}/>{result && <> → <Status coverage={result.coverage}/></>}
            </div>
            {result && item.relation!==result.relation && result.relation &&
              <small>{relationLabels[result.relation] || 'Comparable results'}</small>}
          </li>
        })}
        </ul>
      </div>}
      {query && <div className="history-query"><strong>{second?'Targeted search query':'Planned search query'}</strong><p>{query}</p></div>}
      {second && <div className="history-findings">
        <h4>Findings from the second assessment</h4>
        {groups.map(([label,items])=>items.length>0 ? <details key={label} open={label==='Added'}>
          <summary>{items.length} {label.toLowerCase()} <ChevronDown aria-hidden="true"/></summary>
          <ul>{items.map(item=><li key={item.key}>
            {item.requirement ? <button type="button" onClick={()=>onFinding(item)}>{item.claim}</button> : <p>{item.claim}</p>}
            {item.source?.title && <small>{item.source.title}</small>}
          </li>)}</ul>
        </details> : null)}
        {!groups[0][1].length && <p>No new findings were recorded in the second assessment.</p>}
      </div>}
      {second && <button type="button" className="evidence-jump" onClick={onReview}>Review the first assessment</button>}
    </div>
  </details>
}

export default function EvidenceWorkspace({snapshots,status,scope,turns,turn,onTurn,selection,onSelect,onDiscover,notice}){
  const latest = snapshots.at(-1)
  const selected = snapshots.find(item=>item.pass===selection.pass) || latest
  const requirements = selected?.requirements || []
  const objectives = [...new Set(requirements.map(item=>item.objective))]
  const requirement = requirements.find(item=>item.id===selection.requirementId)
  const objective = requirement?.objective || selection.objective
  const evidence = requirement ? selected.evidence.filter(item=>item.requirement?.id===requirement.id) : []
  const first = snapshots.find(item=>item.pass===1)
  const second = snapshots.find(item=>item.pass===2)
  const focusCard = useRef(null)
  useEffect(()=>{
    if(selection.evidenceKey) focusCard.current?.focus({preventScroll:false})
  },[selection,selected])

  return <div className="evidence-workspace">
    {(scope || turns.some(isResearchTurn)) && <div className="evidence-workspace-header">
      {scope && <p>{scope}</p>}
      {turns.some(isResearchTurn) && <label>Research question
        <select value={turn ?? ''} onChange={e=>onTurn(e.target.value===''?null:Number(e.target.value))}>
          <option value="">Current run</option>
          {turns.map((item,index)=>isResearchTurn(item) &&
            <option key={index} value={index}>{item.question}</option>)}
        </select>
      </label>}
    </div>}
    {notice ? <p className="panel evidence-empty" role="status">{notice}</p> :
      !selected ? <p className="panel evidence-empty">Run research or select a saved conversation to explore evidence.</p> : <>
        <Coverage assessment={latest} status={status} passCount={latest.pass}/>
        <div className="evidence-layout">
          <aside className="panel objective-list" aria-label="Research objectives">
            <h3>Research objectives</h3>
            {selected!==latest && <p className="assessment-label">Pass {selected.pass} assessment</p>}
            {objectives.map((name,index)=>{
              const items = requirements.filter(item=>item.objective===name)
              const coverage = items.every(item=>item.coverage===items[0].coverage) ? items[0].coverage : 'partial'
              const count = selected.evidence.filter(item=>item.objective===name).length
              const expanded = objective===name
              const id = 'objective-requirements-'+index
              return <div className="objective-card" key={name}>
                <button type="button" className="objective-toggle" aria-expanded={expanded} aria-controls={id}
                  onClick={()=>onSelect({pass:selection.pass,objective:expanded?undefined:name})}>
                  <span><strong>{name}</strong><small>{items.length} {selected.hasRequirements?
                    (items.length===1?'requirement':'requirements'):'assessment'} · {count} {count===1?'finding':'findings'}</small></span>
                  <Status coverage={coverage}/>
                  <ChevronDown aria-hidden="true"/>
                </button>
                <div id={id} hidden={!expanded}>
                  {items.map(item=><button type="button" className="objective-requirement" key={item.id}
                    aria-pressed={item===requirement} onClick={()=>onSelect({pass:selection.pass,requirementId:item.id})}>
                    <span>{item.need}</span><Status coverage={item.coverage}/>
                  </button>)}
                </div>
              </div>
            })}
            {!objectives.length && <p>No objectives were recorded for this assessment.</p>}
          </aside>
          <section className="panel requirement-panel" aria-label="Evidence details">
            {selected!==latest && <div className="historical-assessment">
              <span>Viewing Pass {selected.pass}</span>
              <button type="button" className="evidence-jump"
                onClick={()=>onSelect({objective,requirementId:requirement?.id})}>Return to latest assessment</button>
            </div>}
            {requirement ? <>
              <div className="requirement-heading">
                <span>{requirement.objective}</span>
                <h3>{requirement.need}</h3><Status coverage={requirement.coverage}/>
              </div>
              {requirement.coverage!=='covered' ? <p className="requirement-gap">
                {relationLabels[requirement.relation] || (evidence.length?
                  'The saved evidence only partially addresses this requirement.':'No validated passage was recorded for this requirement.')}
              </p> : relationLabels[requirement.relation] && <p>{relationLabels[requirement.relation]}</p>}
              {evidence.length>0 && <><h4 className="findings-heading"><BookOpen aria-hidden="true"/> Supporting evidence</h4>
                {evidence.map(item=><div key={item.key} tabIndex={selection.evidenceKey===item.key?-1:undefined}
                  ref={selection.evidenceKey===item.key?focusCard:null}>
                  <EvidenceCard item={item} showProvenance onDiscover={onDiscover}/>
                </div>)}</>}
            </> : <div className="requirement-empty">
              <BookOpen aria-hidden="true"/>
              <h3>{objective || 'Evidence details'}</h3>
              <p>{objective?'Select a requirement to see its assessment and supporting evidence.':
                'Select a research objective to see its requirements.'}</p>
            </div>}
          </section>
        </div>
        <ResearchHistory key={turn ?? scope} first={first} second={second}
          onReview={()=>onSelect({pass:first.pass,objective,requirementId:requirement?.id})}
          onFinding={item=>onSelect({requirementId:item.requirement.id,evidenceKey:item.key})}/>
      </>}
  </div>
}

