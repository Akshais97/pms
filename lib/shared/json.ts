/** The shape a server value has after it crosses the API: dates arrive as ISO strings. */
export type Json<T> = T extends Date ? string : T extends (infer U)[] ? Json<U>[] : T extends object ? { [K in keyof T]: Json<T[K]> } : T;
/** What a page receives from a service function. */
export type Reply<F extends (...args: never[]) => Promise<unknown>> = Json<Awaited<ReturnType<F>>>;
