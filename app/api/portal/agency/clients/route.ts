import { agencyRoute } from "@/lib/server/http";
import { clientsView } from "@/lib/server/services/agency/clients";
export const GET = agencyRoute(async (_req, a) => clientsView(a));
