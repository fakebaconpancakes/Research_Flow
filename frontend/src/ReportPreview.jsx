import React from 'react'

const coverageLabels = {covered:'Supported', partial:'Limited evidence', missing:'Evidence gap', unassessed:'Unassessed'}
const comparisonLabels = {
  comparable:'Comparable conditions',
  incomparable:'Methods or conditions differ, so a direct comparison is unresolved',
  conflicting:'Comparable results conflict',
  unknown:'Comparable conditions could not be verified',
}
const conversationSections = [
  ['discussion_points','Main discussion points'], ['important_information','Important information'],
  ['decisions','Decisions'], ['action_items','Action items'], ['outstanding_questions','Outstanding questions'],
]

function CitedText({text, citations=[], numbers}) {
  const unique = [...new Map(citations.map(ref=>[ref.url,ref])).values()]
  if (!unique.length) return text
  const punctuation = text.match(/[.!?]$/)?.[0] || ''
  const sentence = punctuation ? text.slice(0,-1) : text
  const lastSpace = sentence.lastIndexOf(' ')
  return <>{sentence.slice(0,lastSpace+1)}<span className="report-citation-group">
    {sentence.slice(lastSpace+1)}{' ['}
    {unique.map((ref,index)=><React.Fragment key={ref.url}>
      {index>0 && ', '}
      <a href={ref.url} target="_blank" rel="noreferrer">
        {numbers.get(ref.number)}{ref.page ? ', p. '+ref.page : ''}
      </a>
    </React.Fragment>)}{']'}{punctuation}
  </span></>
}

function ResearchSections({report}) {
  const requirements = report.topics.flatMap(topic=>topic.requirements)
  const comparisons = requirements.filter(item=>item.relation && item.relation!=='unknown' && item.citations.length)
  const legacyGaps = [...new Set(report.topics.flatMap(topic=>topic.gaps))]
  const paragraphCitations = paragraph=>paragraph.references.flatMap(id=>report.findings[id]?.citation || [])
  const findings = report.key_findings.map(id=>report.findings[id])
  const orderedCitations = [
    ...report.executive_summary.flatMap(paragraphCitations), ...findings.map(item=>item.citation),
    ...comparisons.flatMap(item=>item.citations), ...report.conclusion.flatMap(paragraphCitations),
  ]
  const sourceByNumber = new Map(report.sources.map(source=>[source.number,source]))
  const sources = [...new Set(orderedCitations.map(ref=>ref.number))].map(number=>sourceByNumber.get(number))
  const numbers = new Map(sources.map((source,index)=>[source.number,index+1]))
  const synthesis = paragraphs=>paragraphs.map((paragraph,index)=><p key={index}>
    <CitedText text={paragraph.text} citations={paragraphCitations(paragraph)} numbers={numbers}/>
  </p>)

  return <>
    <section id="report-summary"><h3>Executive summary</h3>
      {synthesis(report.executive_summary)}
    </section>
    <section id="report-objectives"><h3>Research objectives</h3>
      {report.topics.map(topic=><div className="report-document-topic" key={topic.turn}>
        <p>{topic.scope}</p>
        {topic.objectives.length>0 && <ul>{topic.objectives.map((objective,i)=><li key={i}>{objective}</li>)}</ul>}
      </div>)}
    </section>
    <section id="report-findings"><h3>Key findings</h3>
      {findings.length ? findings.map(item=><p key={item.id}>
        <CitedText text={item.claim} citations={[item.citation]} numbers={numbers}/>
      </p>) : <p>No validated findings were available for the included research.</p>}
    </section>
    {comparisons.length>0 && <section><h3>Comparative analysis</h3>
      {comparisons.map(item=><p key={item.id}>
        {item.need.replace(/[.!?]$/, '')}.{' '}
        <CitedText text={comparisonLabels[item.relation]+'.'} citations={item.citations} numbers={numbers}/>
      </p>)}
    </section>}
    {(requirements.length>0 || legacyGaps.length>0) && <section id="report-coverage">
      <h3>Evidence coverage and limitations</h3>
      {requirements.length>0 && <table className="report-coverage-table">
        <thead><tr><th scope="col">Evidence requirement</th><th scope="col">Assessment</th></tr></thead>
        {report.topics.filter(topic=>topic.requirements.length).map(topic=><tbody key={topic.turn}>
          {report.topics.length>1 && <tr className="report-coverage-topic"><th colSpan="2" scope="rowgroup">{topic.scope}</th></tr>}
          {topic.requirements.map(item=><tr key={item.id}>
            <td>{item.need}</td>
            <td>{coverageLabels[item.coverage]}
              {item.relation && item.relation!=='comparable' && <small>{comparisonLabels[item.relation]}</small>}
            </td>
          </tr>)}
        </tbody>)}
      </table>}
      {legacyGaps.length>0 && <ul>{legacyGaps.map(gap=><li key={gap}>{gap}</li>)}</ul>}
    </section>}
    <section><h3>Conclusion</h3>
      {synthesis(report.conclusion)}
    </section>
    {sources.length>0 && <section id="report-sources"><h3>References</h3>
      <ol className="report-document-sources">{sources.map((source,index)=><li key={source.number}>
        <span aria-hidden="true">[{index+1}]</span>
        <div>
          <a href={source.url} target="_blank" rel="noreferrer">{source.title}</a>
          {source.year && <> ({source.year})</>}
          {Object.entries(source.pages).map(([page,url])=><React.Fragment key={page}>
            {' · '}<a className="report-source-page" href={url} target="_blank" rel="noreferrer">PDF p. {page}</a>
          </React.Fragment>)}
        </div>
      </li>)}</ol>
    </section>}
  </>
}

export default function ReportPreview({report}) {
  const research = report.kind==='research'
  return <article className="report-document" aria-label={research?'Generated research report':'Generated conversation summary'}>
    <p className="report-metadata">{research?'Research report':'Conversation summary'}</p>
    <h2>{report.title}</h2>
    {(report.omitted_turns>0 || report.excerpts) && <p className="report-scope-note">
      {research?'This report covers the most recent research included in the saved evidence.':
        'This summary draws on recent messages and may use excerpts from longer replies.'}
    </p>}
    {research && <nav className="report-outline" aria-label="Document outline">
      <a href="#report-summary">Summary</a><a href="#report-objectives">Objectives</a>
      <a href="#report-findings">Findings</a>
      {report.topics.some(topic=>topic.requirements.length || topic.gaps.length) && <a href="#report-coverage">Coverage</a>}
      {report.sources.length>0 && <a href="#report-sources">References</a>}
    </nav>}
    {research ? <ResearchSections report={report}/> : <>
      <section><h3>Overview</h3><p>{report.overview}</p></section>
      {conversationSections.filter(([key])=>report[key].length>0).map(([key,label])=><section key={key}>
        <h3>{label}</h3><ul>{report[key].map((item,i)=><li key={i}>{item}</li>)}</ul>
      </section>)}
    </>}
  </article>
}

