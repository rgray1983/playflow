// Safe to import from browser code: no database imports here.
export const methodLabels={cash:"Cash",square:"Square card",card:"Card, outside terminal",other:"Other"} as const;
export type MethodKey=keyof typeof methodLabels;
export const membershipStatusLabels={ACTIVE:"Active",USED_UP:"Visits used up",PAUSED:"Paused",PENDING:"Awaiting payment",EXPIRED:"Expired",CANCELLED:"Ended early"} as const;
export type MembershipState=keyof typeof membershipStatusLabels;
export const movementLabels:Record<string,string>={CASH_IN:"Cash added",CASH_OUT:"Cash taken out",BANK_DROP:"Bank deposit"};
