"use client";
import { Panel } from "./Dashboard";

const btn = "rounded-md border border-amber-400/60 bg-amber-400/10 px-3 py-2 text-sm font-semibold text-amber-200 hover:bg-amber-400/20";

function Sec({ id, title, open, children }: { id: string; title: string; open?: boolean; children: React.ReactNode }) {
  return (
    <details id={id} open={open} className="group scroll-mt-3 rounded-lg border border-[#3a2c1e] bg-black/20 p-3">
      <summary className="cursor-pointer select-none text-sm font-semibold text-amber-100 marker:text-amber-400">{title}</summary>
      <div className="mt-2 space-y-2 text-sm text-slate-200">{children}</div>
    </details>
  );
}
const Term = ({ t, children }: { t: string; children: React.ReactNode }) => (<div><b className="text-amber-200">{t}</b> <span className="text-slate-300">{children}</span></div>);

export default function GuideView({ onStart }: { onStart: () => void }) {
  return (
    <div className="space-y-3">
      <Panel title="User guide · how to use SensorSleuth" right={<button className={btn} onClick={onStart}>Start investigating →</button>}>
        <p className="text-sm text-slate-300">SensorSleuth helps you decide whether a sudden change in an air-quality sensor is <b>real pollution</b> or a <b>sensor problem</b>. This page explains how to use it and how to read what it shows. Open any section below.</p>
        <nav aria-label="Guide contents" className="mt-2 flex flex-wrap gap-1.5 text-xs">
          {[["quick", "Quick start"], ["read", "Reading a result"], ["tools", "Tools tour"], ["gloss", "Glossary"], ["faq", "Troubleshooting"], ["limits", "Limits & data"], ["keys", "Accessibility"]].map(([id, l]) => (
            <a key={id} href={`#${id}`} onClick={() => (document.getElementById(id) as HTMLDetailsElement | null)?.setAttribute("open", "")} className="rounded-full border border-[#5a4026] px-2.5 py-1 text-amber-100 hover:bg-[#2a2018]">{l}</a>))}
        </nav>
      </Panel>

      <Sec id="quick" title="1 · Quick start (about a minute)" open>
        <ol className="list-decimal space-y-1 pl-5">
          <li><b>Choose a station.</b> Use the sensor list, or type a city or zip code in the search box and press <i>Find nearest sensor</i>. You can also pick any active station from the <i>Global radar</i>.</li>
          <li><b>Choose dates</b> (default: the last week). SensorSleuth always loads 30 days of history so it can compare against what is normal for that sensor.</li>
          <li><b>Press Investigate.</b> Six steps stream in live: fetch data, detect anomalies, three agents, a Skeptic, then the Adjudicator. A run usually takes 10 to 40 seconds.</li>
          <li><b>Read the verdict</b>, then click evidence items to see the raw measurements behind them (next section).</li>
        </ol>
      </Sec>

      <Sec id="read" title="2 · Reading a result">
        <Term t="Verdict.">One of <i>real pollution event</i>, <i>sensor fault</i>, <i>data gap</i> or <i>inconclusive</i>. "Inconclusive" is a valid, honest answer when the evidence is thin or conflicting.</Term>
        <Term t="Evidence strength.">Strong / Moderate / Limited. A deterministic score built from five measurable parts (anomaly size, how many neighbours agree, how much paired data backs the comparison, how unusual it is for this sensor, data completeness). It is <b>not</b> a probability.</Term>
        <Term t="Model-stated confidence.">The AI's own judgement, shown separately and labelled <i>uncalibrated</i>. Treat it as a hint, not a measurement.</Term>
        <Term t="Rule-based cross-check.">A simple fixed rule applied to the same numbers. If it agrees with the AI, good; if it differs, read the Skeptic review closely.</Term>
        <Term t="Competing hypotheses.">Every explanation (real event, sensor fault, data gap, calibration drift) is rated <i>favored</i>, <i>plausible</i> or <i>unlikely</i>, with a reason.</Term>
        <Term t="Skeptic review.">Objections raised against the leading explanation, with severity. If the verdict "looks fragile", believe it less.</Term>
        <Term t="Evidence items.">Click one to open its formula and the actual hourly readings, with the anomaly hours highlighted. Items marked "metric not found" could not be verified and should be ignored.</Term>
      </Sec>

      <Sec id="tools" title="3 · Tools tour">
        <ul className="list-disc space-y-1 pl-5">
          <li><b>3D map and replay.</b> Each column is a sensor; height and colour show PM2.5 at the selected hour. Press <i>Replay incident</i> (speed 1x to 10x) or drag the time slider. A red glow marks a sensor that is unusual compared with its own history.</li>
          <li><b>What-If simulator.</b> Change the detection threshold, the baseline window, exclude a neighbour, or remove the suspicious readings. Everything is recalculated from the same measurements and labelled as a simulation. The AI verdict itself is not re-run.</li>
          <li><b>Evidence graph.</b> Shows which evidence supports the verdict and which Skeptic concerns challenge it. Click a node to trace it.</li>
          <li><b>Agent activity.</b> Each agent's input and validated output, so you can check how conclusions were reached.</li>
          <li><b>Propagation, reliability, autopsy.</b> Which neighbours saw the change and when; how trustworthy each sensor's data has been; a rule-based health check of the target sensor.</li>
          <li><b>Fingerprint and leaderboard.</b> A statistical signature of the event, similar earlier events (also from your past investigations in this browser), and the most unusual events in the network.</li>
          <li><b>Cross-pollutant check.</b> Did other pollutants at the same station move too? Many stations only report PM2.5.</li>
          <li><b>Ask the investigation.</b> Ask a question; answers use only this investigation's data and cite the metrics they used.</li>
          <li><b>Views in the sidebar.</b> <i>Global radar</i> (active stations anywhere), <i>Live feed and hotspots</i> (recent anomalies and clusters of elevated stations), <i>Compare locations</i>, and <i>History</i>.</li>
          <li><b>Export.</b> Sidebar buttons download a Markdown report or the raw JSON.</li>
        </ul>
      </Sec>

      <Sec id="gloss" title="4 · Glossary">
        <Term t="PM2.5 (µg/m³).">Fine particles under 2.5 micrometres, measured in micrograms per cubic metre of air. Colours: green ≤ 9, yellow ≤ 35, orange ≤ 55, red ≤ 150, purple above.</Term>
        <Term t="Modified z-score.">How far a reading is from the recent median, measured in median absolute deviations (MAD). A value of 3.5 or more flags a spike or drop.</Term>
        <Term t="Flat-line.">The same value repeated for 6+ hours, a common sign of a stuck sensor.</Term>
        <Term t="Gap.">3+ consecutive missing hourly readings. A gap is missing data, not a low reading.</Term>
        <Term t="Onset lag.">Hours between the target sensor's change and a neighbour's. Near 0 means it appeared everywhere at once.</Term>
        <Term t="Data Reliability Index.">A heuristic from completeness, gaps, flat-lines, zero readings and jumps. It is not an accuracy rating.</Term>
        <Term t="Hotspot.">Two or more nearby stations that are elevated together. Nothing is interpolated between stations.</Term>
        <Term t="Input hash.">A short fingerprint of the numbers the agents saw, so the statistics can be reproduced.</Term>
      </Sec>

      <Sec id="faq" title="5 · Troubleshooting">
        <Term t="It is slow.">Free AI and data services are rate-limited. The app retries and switches models automatically. If a run fails, wait a minute and try again. Repeating the same sensor and dates within 15 minutes is instant.</Term>
        <Term t={"\"No hourly readings\" or a station is missing."}>Some providers only publish daily summaries to OpenAQ. Those stations are hidden from search results; pick another one or widen the dates.</Term>
        <Term t="Verdict is inconclusive.">Usually too few neighbours reporting, or mixed agreement. Check the evidence strength breakdown to see which part is weak.</Term>
        <Term t="Too many requests.">There is a per-address limit (10 investigations per 10 minutes) and a daily budget. Try again after the time shown.</Term>
        <Term t="Is the data real?">Yes. Every reading comes live from OpenAQ. Simulations and the What-If tool are always labelled.</Term>
      </Sec>

      <Sec id="limits" title="6 · Limits and data sources">
        <ul className="list-disc space-y-1 pl-5">
          <li>Neighbouring sensors may share a network or calibration, so agreement is not independent proof. Correlation never proves a pollution source.</li>
          <li>AI wording can vary between runs; the statistics, evidence strength and rule-based verdict do not.</li>
          <li>Wind comes from a weather model (Open-Meteo), not a station. Maps use OpenFreeMap and OpenStreetMap data.</li>
          <li>Investigation history is stored in your browser only. Clear it from the History view.</li>
          <li>This is a decision aid, not a health or regulatory authority. Confirm important findings with the station operator.</li>
        </ul>
      </Sec>

      <Sec id="keys" title="7 · Keyboard and accessibility">
        <ul className="list-disc space-y-1 pl-5">
          <li>Everything is reachable with <kbd>Tab</kbd>; press <kbd>Enter</kbd> or <kbd>Space</kbd> on buttons, chips, evidence items and table rows.</li>
          <li>On sliders (time cursor, What-If thresholds) use the arrow keys.</li>
          <li>A "Skip to main content" link appears on the first <kbd>Tab</kbd>. On small screens a scrolling menu replaces the sidebar.</li>
        </ul>
      </Sec>
    </div>
  );
}
