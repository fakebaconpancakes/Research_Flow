export const hostedDemo = import.meta.env.MODE === 'hosted-demo'

export async function demoPlayback() {
  return (await import('./demo-playback.json')).default
}

export function playDemoEvents(events, runId) {
  let timer
  const source = {close:()=>clearTimeout(timer)}
  function send(index) {
    const event = events[index]
    if(!event) return
    const delay = {node_started:260,tool_started:180}[event.type] ?? 20
    timer = setTimeout(()=>{
      send(index+1)
      source.onmessage?.({data:JSON.stringify({...event,run_id:runId})})
    },delay)
  }
  send(0)
  return source
}
