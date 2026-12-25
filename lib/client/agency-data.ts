/** Where each agency area reads its data. The pages and the quiet preloading share it, so they fill the same cache. */
const by = (client?: string) => (client ? `?client=${client}` : ""), and = (client?: string) => (client ? `&client=${client}` : "");
const area = (name: string) => (client?: string) => ({ queryKey: ["agency", name, client ?? "all"], url: `/api/portal/agency/${name}${by(client)}` });
const month = (name: string) => (period: string, client?: string) => ({ queryKey: ["agency", name, period, client ?? "all"], url: `/api/portal/agency/${name}?period=${period}${and(client)}` });

/** The month it is here, as YYYY-MM. */
export const thisMonth = () => new Date().toLocaleDateString("en-CA").slice(0, 7);

export const agencyData = {
  overview: area("overview"), today: area("today"), production: area("production"), intake: area("intake"),
  commercial: month("commercial"), reporting: month("reporting"),
  clients: { queryKey: ["agency", "clients"], url: "/api/portal/agency/clients" },
  radar: { queryKey: ["agency", "radar"], url: "/api/portal/agency/radar" },
  team: (week?: string | null) => ({ queryKey: ["agency", "team", week ?? "now"], url: `/api/portal/agency/team${week ? `?week=${week}` : ""}` }),
};
