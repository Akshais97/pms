"use client";
// Adapted from Marketerp/files/app/review/conversation.tsx. IDs come from account membership.
import { useRef, useState } from "react";
import { splitMentions } from "@/lib/shared/mentions";

type Member = {id:string; name:string};
export function CommentField({body,change,people,mentions,tag,label,focus,disabled}:{
  body:string; change:(value:string)=>void; people:Member[]; mentions:string[]; tag:(ids:string[])=>void;
  label:string; focus?:boolean; disabled?:boolean;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const [cursor, setCursor] = useState(-1);
  const [index,setIndex] = useState(0);
  const match = cursor<0 ? null : body.slice(0,cursor).match(/(?:^|\s)@([^@\n]{0,48})$/);
  const options = match ? people.filter(p=>p.name.toLowerCase().startsWith(match[1].toLowerCase())).slice(0,5) : [];
  function pick(person:Member) {
    if (!match) return;
    const start = cursor - match[1].length;
    const next = body.slice(0,start)+person.name+" "+body.slice(cursor);
    if (next.length>5000) return;
    change(next);
    tag([...new Set([...mentions,person.id])]);
    setCursor(-1);
    const end = start+person.name.length+1;
    requestAnimationFrame(()=>{field.current?.focus(); field.current?.setSelectionRange(end,end);});
  }
  return <div className="comment-field">
    <textarea ref={field} className="input" autoFocus={focus} required disabled={disabled}
      aria-label={label} placeholder={label==="Comment"?"Leave feedback or @mention someone…":"Write a message or @mention someone…"}
      value={body} maxLength={5000} onSelect={e=>{setCursor(e.currentTarget.selectionStart);setIndex(0);}}
      onChange={e=>{
        const text=e.target.value;
        change(text);
        tag(mentions.filter(id=>{
          const name=people.find(p=>p.id===id)?.name;
          return !name || !body.includes("@"+name) || text.includes("@"+name);
        }));
        setCursor(e.target.selectionStart);setIndex(0);
      }}
      onKeyDown={e=>{
        if(e.nativeEvent.isComposing)return;
        if(options.length && ["ArrowUp","ArrowDown","Enter","Escape"].includes(e.key)){
          e.preventDefault();e.stopPropagation();
          if(e.key==="Escape")setCursor(-1);
          else if(e.key==="Enter")pick(options[index] || options[0]);
          else setIndex((index+(e.key==="ArrowDown"?1:-1)+options.length)%options.length);
        }else if(e.key==="Enter" && (e.ctrlKey||e.metaKey)){e.preventDefault();e.currentTarget.form?.requestSubmit();}
      }}
    />
    {options.length>0 && <div className="mention-picker">
      {options.map((person,i)=><button type="button" key={person.id} data-active={index===i}
        onMouseDown={e=>e.preventDefault()} onClick={()=>pick(person)}>@{person.name}</button>)}
    </div>}
  </div>;
}

export function MessageBody({text,people}: {text:string; people:Member[]}) {
  return <span className="comment-text">{splitMentions(text,people.map(p=>p.name)).map((s,i)=>i%2?<mark key={i}>{s}</mark>:s)}</span>;
}
