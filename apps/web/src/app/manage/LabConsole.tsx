'use client';

import {useState, type CSSProperties, type ReactNode} from 'react';

type Project = {id: string; name: string; panel: ReactNode};

export function LabConsole({projects}: {projects: Project[]}) {
  const [selection, setSelection] = useState(0);
  if (!projects.length) return null;
  const active = projects[selection] ? selection : 0;
  return <section className="lab-console" aria-label="安全核验工作区">
    {projects.length > 1 && (
      <div className="lab-options" role="group" aria-label="选择核验项目"
        style={{'--projects': projects.length, '--active': active} as CSSProperties}>
        {projects.map((p, i) => (
          <button type="button" key={p.id} onKeyDown={event => {
            const group = event.currentTarget.parentElement;
            if (!group) return;
            const columns = getComputedStyle(group).gridTemplateColumns.split(' ').length;
            const n = projects.length;
            const next = {ArrowRight: (i + 1) % n, ArrowLeft: (i + n - 1) % n,
              Home: 0, End: n - 1, ArrowUp: (i + n - columns) % n, ArrowDown: (i + columns) % n}[event.key];
            if (next == null || next === i) return;
            event.preventDefault();
            group.querySelectorAll('button')[next]?.focus({preventScroll:true});
            setSelection(next);
          }} onClick={event => {
            setSelection(i);
            event.currentTarget.scrollIntoView({block: 'nearest', inline: 'nearest'});
          }} aria-pressed={i === active} aria-controls={'lab-' + p.id}>
            <code>{p.id}</code><span>{p.name}</span>
          </button>
        ))}
      </div>
    )}
    <div className="lab-stage">{projects.map((p, i) => (
      <article id={'lab-' + p.id} key={p.id} hidden={i !== active} aria-label={p.name}>
        {p.panel}
      </article>
    ))}</div>
  </section>;
}
