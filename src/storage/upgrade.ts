type Data = Readonly<Record<string, unknown>>;
interface OldState { readonly cards: Readonly<Record<string, Data>> }

/**
 * Version 2: a card has any number of named checklists, instead of one without a name. The one it
 * had takes the ID of the card, so that the saved board and the log agree on it.
 */
export function splitChecklist<T extends { readonly state: unknown }>(saved: T): T {
  const state = saved.state as OldState;
  const cards = Object.entries(state.cards).map(([id, { checklist, ...card }]) => {
    if (!Array.isArray(checklist)) return [id, state.cards[id]] as const;
    const items = checklist as readonly Data[];
    return [id, {
      ...card, checklists: items.length ? [{ id, name: 'Checklist', pos: 'a0' }] : [], checks: items.map((item) => ({ ...item, list: id })),
    }] as const;
  });
  return { ...saved, state: { ...state, cards: Object.fromEntries(cards) } };
}

export function nameChecklist<T extends { readonly op: unknown }>(logged: T): T {
  const op = logged.op as Data;
  return op.t === 'check.add' && !op.list ? { ...logged, op: { ...op, list: op.card } } : logged;
}
