import { useState } from 'react'

type Commit = { id: string; msg: string; author: string; when: string; refs?: string[]; head?: boolean; lane: number }

// Placeholder data until the Rust git backend (git2) is wired up through Tauri commands.
const COMMITS: Commit[] = [
  { id: 'a91f3c2', msg: 'Add commit graph lane layout', author: 'You', when: '2m ago', refs: ['main'], head: true, lane: 0 },
  { id: '7be20d1', msg: 'Merge branch feature/staging into main', author: 'You', when: '1h ago', lane: 0 },
  { id: 'c4d8a77', msg: 'Hunk and line staging', author: 'You', when: '3h ago', refs: ['feature/staging'], lane: 1 },
  { id: '19ab6ee', msg: 'Theme tokens from BoardHydra', author: 'You', when: '5h ago', lane: 0 },
  { id: 'f03c915', msg: 'Initial commit', author: 'You', when: 'yesterday', refs: ['v0.0.1'], lane: 0 },
]
const LANE_COLORS = ['var(--gold)', 'var(--cyan)', 'var(--violet)']

export default function App() {
  const [tabs] = useState(['gitstar', 'boardhydra'])
  const [active, setActive] = useState(0)
  const [selected, setSelected] = useState(COMMITS[0].id)

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><span className="star">★</span> Gitstar</div>
        {tabs.map((t, i) => (
          <button key={t} className={'tab' + (i === active ? ' active' : '')} onClick={() => setActive(i)}>{t}</button>
        ))}
        <button className="tab">＋</button>
        <div className="spacer" />
        <button className="pill ghost" disabled title="Two-way GitHub sync is coming soon">GitHub Sync · Coming soon</button>
      </header>

      <div className="main">
        <aside className="side">
          <Section title="Local">
            <Item current>main</Item><Item>feature/staging</Item>
          </Section>
          <Section title="Remote"><Item count={2}>origin</Item></Section>
          <Section title="Tags"><Item>v0.0.1</Item></Section>
          <Section title="Stashes"><Item>WIP: diff view</Item></Section>
          <div className="spacer" />
          <div className="ad">
            <small>Sponsored</small>
            <strong>BoardHydra</strong>
            <p>Run your whole team from one board. Free to start.</p>
            <a href="https://boardhydra.com" target="_blank" rel="noreferrer">Take a look →</a>
          </div>
        </aside>

        <section className="graph">
          <div className="graph-head"><span>Branch</span><span>Message</span><span>Author</span><span>When</span></div>
          {COMMITS.map(c => (
            <div key={c.id} className={'commit-row' + (c.id === selected ? ' selected' : '')} onClick={() => setSelected(c.id)}>
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <svg width="40" height="40"><line x1="12" y1="0" x2="12" y2="40" stroke={LANE_COLORS[0]} strokeWidth="2" opacity=".5" />
                  <circle cx={12 + c.lane * 14} cy="20" r="5" fill={LANE_COLORS[c.lane]} stroke="var(--bg)" strokeWidth="2" /></svg>
                {c.refs?.map(r => <span key={r} className={'badge' + (c.head ? ' head' : '')}>{r}</span>)}
              </span>
              <span className="msg">{c.msg}</span>
              <span className="author">{c.author}</span>
              <span className="when">{c.when}</span>
            </div>
          ))}
        </section>

        <aside className="detail">
          <div className="card">
            <h3>Unstaged (2)</h3>
            <div className="file"><span className="m mod">M</span>app/src/App.tsx</div>
            <div className="file"><span className="m a">A</span>app/src/theme.css</div>
          </div>
          <div className="card">
            <h3>Commit</h3>
            <textarea rows={3} placeholder="Summary" />
            <button className="btn">Commit to main</button>
          </div>
        </aside>
      </div>

      <footer className="status"><span>● main</span><span>0 ↑ 0 ↓</span><span className="spacer" /><span>Gitstar 0.0.1 · Free</span></footer>
    </div>
  )
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="section"><h3>{title}</h3>{children}</div>
}
function Item({ children, current, count }: { children: React.ReactNode; current?: boolean; count?: number }) {
  return <div className={'item' + (current ? ' current' : '')}><span className="dot" />{children}{count ? <span className="count">{count}</span> : null}</div>
}
