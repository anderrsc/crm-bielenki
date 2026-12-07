"use client";
import { useSyncExternalStore } from "react";

// Somente a conversa efetivamente carregada pelo Atendimento, sem persistência.
let active: string | null = null;
const listeners = new Set<()=>void>();
export function setLiaConversation(id:string|null) {
  if(active===id)return;
  active=id;
  listeners.forEach(fn=>fn());
}
export function getLiaConversation(){return active}
function subscribe(fn:()=>void){listeners.add(fn);return()=>{listeners.delete(fn)}}
export function useLiaConversation(){return useSyncExternalStore(subscribe,getLiaConversation,()=>null)}
