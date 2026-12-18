// Copied from Marketerp/files/app/landing/charts.tsx by scripts/sync-kit.mjs. Do not edit; change the source and re-run npm run kit:sync.
import { useState } from "react";

function Tabs({labels, active, select}: {labels: string[];active:number;select:(i:number)=>void}) {
  return <div className="segments">{labels.map((label,i)=>
    <button key={label} aria-pressed={i===active} onClick={()=>select(i)}>{label}</button>
  )}</div>;
}

const dates:Record<number,string>={
  3:"Concept and media plan",5:"Strategy approval",19:"Creative production",
  23:"Client review",26:"Revisions",27:"Final approval",
};
const values = [
  [0,0,1,1,1,2,3,3,5,7,8,8,9,9,10],
  [0,0,0,0,1,1,1,2,2,3,4,5,7,8,9],
  [0,0,0,1,1,2,2,3,3,3,4,5,5,6,6],
];

export function Chart({index}:{index:number}){
  const [tab,setTab] = useState(0);
  const [day,setDay] = useState(23);
  if(index===0) return (
    <div className="visual progress">
      <Tabs labels={["Delivered","Remaining"]} active={tab} select={setTab}/>
      <div className="bars">
        {["Social posts","Reels","Stories","Emailers"].map((label,i)=>{
          const amount = [10,4,16,3][i], total = [12,6,20,4][i];
          const value=tab ? total-amount : amount;
          return <div key={label}><span>{label}</span><strong>{value}/{total}</strong>
            <div><div style={{width:100*value/total+"%"}} /></div>
          </div>;
        })}
      </div>
    </div>
  );
  if(index===1) return (
    <div className="visual month">
      <div className="kicker">December 2026</div>
      <div className="days">
        {Array.from({length:31},(_,i)=>i+1).map(n=> dates[n] ?
          <button key={n} aria-label={n+" December, "+dates[n]} aria-pressed={n===day} onClick={()=>setDay(n)}>{n}</button>
          : <span key={n}>{n}</span>
        )}
      </div>
      <div aria-live="polite">{day} Dec · {dates[day]}</div>
    </div>
  );
  if(index===2) return (
    <div className="visual brief">
      <div className="kicker">January brief</div>
      <div className="sheet">
        <b>01</b> &nbsp; New Year collection<br/><br/>
        <b>02</b> &nbsp; Offer<br/> &nbsp; &nbsp; <mark>10% off selected collections</mark><br/><br/>
        <b>03</b> &nbsp; Media budget<br/> &nbsp; &nbsp; <strong>Awaiting confirmation</strong><br/><br/>
        <b>04</b> &nbsp; Key dates<br/> &nbsp; &nbsp; New Year · Republic Day
      </div>
    </div>
  );
  const points = values[tab].map((n,i)=>[i*30+10,210-n*19]);
  return (
    <div className="visual graph">
      <Tabs labels={["Delivered","Approved","Revisions"]} active={tab} select={setTab}/>
      <svg viewBox="0 0 440 230" role="img" aria-label={`Sample total, ${values[tab].at(-1)}`} key={tab}>
        {[20,67,115,162,210].map(y=><path key={y} d={`M10 ${y} H430`} stroke="#c6cee0" strokeDasharray="4 4"/>)}
        <polyline points={points.join(" ")} pathLength="1" stroke="currentColor" strokeWidth="2.3" fill="none" />
        {points.map(([x,y])=><circle key={x} cx={x} cy={y} r="3" fill="currentColor"/>)}
      </svg>
      <div className="kicker">Sample campaign · Days 1–15</div>
    </div>
  );
}
