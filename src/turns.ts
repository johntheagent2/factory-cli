/**
 * What the "Stop" hook of a session in a tab runs when its turn ends. Herdr does not tell the Orchestrator of that, so a
 * session that ends its turn without handing over would hold its Ticket up unseen. It never keeps the session from
 * stopping: whatever goes wrong, it says nothing and exits 0.
 */
import { findFeatureFolder, readState, updateState, type AgentRole, type State } from './state.ts';
import * as herdr from './herdr.ts';
import { finalRepoOf } from './places.ts';

/** The Step at which a Ticket waits for the session of a role, and what to tell the Orchestrator when its turn ends. */
const waits = {
  implementer: { step: 'build', told: 'its Implementer ended its turn without a report, so the user may be needed in its tab' },
  deslop: { step: 'deslop', told: 'its deslop ended its turn without "deslop-done"' },
  reviewer: { step: 'review', told: 'its Reviewer ended its turn without "report-review"' },
};

export async function turnEnded(
  [role = '', name = '']: string[],
  { in: folder }: Record<string, string | boolean | undefined>,
): Promise<number> {
  try {
    const session = Object.hasOwn(waits, role) ? waits[role as keyof typeof waits] : undefined;
    const feature = findFeatureFolder(String(folder));
    const state = await readState(feature);
    const final = finalRepoOf(state, name);
    if (final) {
      const { reading, read } = state.finals.find((each) => each.repo === final) ?? {};
      if (role === 'reviewer' && reading && !read && state.orchestrator) {
        herdr.send(state.orchestrator, `${final}: its final Reviewer ended its turn without "report-review". Run "next".`);
      }
    }
    const ticket = state.tickets.find((each) => each.name === name);
    const ownIn = ({ tickets, finals }: State) =>
      final
        ? finals.find((each) => each.repo === final)?.session
        : tickets.find((each) => each.name === name)?.sessions[role as AgentRole];
    const own = ownIn(state);
    // Of one opened again it shows that it can be resumed, should it end.
    if (own && !own.turned && (own.resumed || own.anew)) {
      await updateState(feature, (now) => {
        const current = ownIn(now);
        if (current) current.turned = true;
      });
    }
    const over = (role === 'deslop' && ticket?.deslop?.outcome !== null) || (role === 'reviewer' && !ticket?.review?.reading);
    if (session && ticket?.state === 'running' && ticket.step === session.step && !over && state.orchestrator) {
      herdr.send(state.orchestrator, `${name}: ${session.told}. Run "next".`);
    }
  } catch {
    // The session ends its turn all the same, and "status" shows how it stands.
  }
  return 0;
}
