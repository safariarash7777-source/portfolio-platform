import type { Grant } from './commerce.mjs'
export interface PortfolioFile {
  holdingsVersionId:string
  version:number
  asOf:number
  positions:{title:string;quantity:number|null;unit:string;asOf:string}[]
}
export interface CareCase {
  id:string
  owner:string
  version:number
  service:Grant['service']
  state:'pending'|'reviewing'|'draft'|'approved'|'published'|'revoked'|'expired'
  file?:PortfolioFile
  questions?:{text:string;at:number;reply?:string}[]
  followups?:number
  durationMs?:number|null
  expires?:number
  answer?:string
}
export interface CareView {
  cases:CareCase[]
  file?:PortfolioFile|null
  fileState?:'ready'|'empty'|'error'
  review?:Grant|null
}
export interface CareDB {care:{files:Record<string,unknown>;cases:unknown[]}}
export function init(db:object,now:number):asserts db is CareDB
export function bindPortfolio(db:object,id:string,snapshot:{file:PortfolioFile;fileState:'ready'}|{file:null;fileState:'empty'|'error'}):void
export function act(db:object,id:string,body:Record<string,unknown>,now:number):void
export function view(db:object,id:string,now:number):CareView
