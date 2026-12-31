import type { ReactNode } from 'react';
import type { AppState, ModelInfo, RewriterInfo } from '../core/api.js';
import { languageName, size, type Call } from './client.js';

export function ModelsPage({ state, call }: { state: AppState; call: Call }) {
  return (
    <section className="page">
      <h1>Models</h1>
      <p>Every model runs on this computer and has an approved open-source licence. Models with any other licence are refused.</p>
      {state.modelProblems.map((p) => <p key={p} className="notice warning">{p}</p>)}
      <h2>Speech to text</h2>
      <ul className="models">{state.models.filter((m) => !m.roles.includes('speakers')).map((m) => <Model key={m.id} model={m} call={call}>{m.languages.map(languageName).join(', ')}</Model>)}</ul>

      <h2>Speakers</h2>
      <ul className="models">{state.models.filter((m) => m.roles.includes('speakers')).map((m) => <Model key={m.id} model={m} call={call}>Tells people apart by their voice, in any language</Model>)}</ul>

      <h2>Rewriting</h2>
      {!state.settings.rewriting ? <p>Off. To get readable text and summaries, turn on <b>Rewriting</b> in Settings.</p> : <>
      <p>These turn a transcript into readable text or a summary. <a href="https://ollama.com/download" target="_blank" rel="noreferrer">Ollama</a> keeps and runs them, only on this computer. Its online models are always refused.</p>
      {state.ollamaProblem ? <p className="notice warning">{state.ollamaProblem} <button className="link" onClick={() => void call('checkOllama', undefined)}>Look again</button></p>
        : <ul className="models">{state.rewriters.map((m) => <Model key={m.id} model={m} call={call}>{m.id === state.settings.rewriteModel ? 'Used unless you choose another' : 'An alternative'}</Model>)}</ul>}</>}
    </section>
  );
}

function Model({ model: m, call, children }: { model: ModelInfo | RewriterInfo; call: Call; children: ReactNode }) {
  const wrong = m.state === 'damaged' ? 'Files are missing or damaged' : m.state === 'different' ? 'Ollama has another version, which is not used' : null;
  return (
        <li>
          <div>
            <h2>{m.name}</h2>
            <p>{children}</p>
            <p>{size(m.bytes)} download · <a href={m.licence.url} target="_blank" rel="noreferrer">{m.licence.spdx} licence</a></p>
          </div>
          {m.progress ? <div className="job">
            <span>{m.progress.stage === 'unpacking' ? 'Unpacking…' : m.progress.stage === 'waiting' ? 'Waiting…' : `${size(m.progress.doneBytes)} of ${size(m.progress.totalBytes)}`}</span>
            <progress aria-label={`Download of ${m.name}`} max={m.progress.totalBytes} value={m.progress.stage !== 'downloading' ? undefined : m.progress.doneBytes} />
            <button onClick={() => void call('cancelInstall', { id: m.id })}>Cancel</button>
          </div> : m.state === 'ready' ? <div><span className="ready">Installed</span><button onClick={() => void call('removeModel', { id: m.id })}>Remove</button></div>
            : <div>{wrong && <span className="damaged">{wrong}</span>}<button className="primary" onClick={() => void call('installModel', { id: m.id })}>{wrong ? 'Download again' : 'Download'}</button></div>}
        </li>
  );
}
