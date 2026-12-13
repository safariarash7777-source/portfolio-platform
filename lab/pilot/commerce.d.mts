export interface Resource {title:string; url:string; archive:boolean}
export interface Offer {
 courseId?:string|null
 courseVersion?:number|null
 id:string
 title:string
 price:number
 version:number
 description:string
 level:'none'|'group'|'plus'
 service:'none'|'portfolio'|'budget'
 months:number
 limit:number
 days:number
 followups:number
 startsAt:number|null
 endsAt:number|null
 courseCapacity:number|null
 reviewCapacity:number|null
 responseHours:number|null
 renewal:boolean
 upgrade:boolean
 archived:boolean
 resources?:Resource[]
 webinarIds?:string[]
}
export interface Product extends Offer {
 full:boolean
 fullCourse:boolean
 fullReview:boolean
 closed:boolean
}
export interface Grant {
 courseId?:string|null
 courseVersion?:number|null
 id:string
 user:string
 product:string|null
 prior?:boolean
 revoked?:boolean
 kind:'course'|'review'
 version:number
 source:string
 starts:number
 expires:number
 level:Offer['level']
 service:Offer['service']
 used:number
 limit:number
 followups:number
 responseHours?:number|null
 resources:Resource[]
 webinarIds:string[]
}
export interface Order {
 id:string
 product:string
 title:string
 user:string
 version:number
 terms:string
 snapshot:Offer
 createdAt:number
 price:number
 status:'manual'|'ready'|'pending'|'paid'|'check'|'wait'
 attemptedAt?:number
 activatedAt?:number
 keepCourse?:boolean
}
export interface ManualRequest {
 id:string
 user:string
 product:string
 grant:string
 title:string
 action:'renew'|'upgrade'
 createdAt:number
 status:'manual'|'approved'|'rejected'
 reason?:string
 terms?:string
 decidedAt?:number
}
export interface Capacity {course:number;review:number}
export interface Rights {course:Grant|null;review:Grant|null}
export interface CommerceState {
 course?:{id:string;version:number;months:number;resources:Resource[];webinarIds:string[]}
 products:Offer[]
 capacity:Capacity
 orders:Order[]
 requests:ManualRequest[]
 prior:{id:string;user:string;note:string}[]
 grants:Grant[]
}
export interface ShopView extends Omit<CommerceState,'course'> {
 courseConflict:boolean
 products:Product[]
 rights:Rights
 shared:string[]
}
export interface CommerceDB {shop:CommerceState}
export function init(db:object,now:number):asserts db is CommerceDB
export function rights(db:CommerceDB,id:string,now:number):Rights
export function activeReviews(db:CommerceDB,id:string,now:number):Grant[]
export function view(db:CommerceDB,id:string,now:number):ShopView
/** The return value can contain a private snapshot. Only expose view() over HTTP. */
export function act(db:CommerceDB,id:string,body:Record<string,unknown>,now:number):Order|Offer|ManualRequest|Capacity
