import { useRef, useState } from 'react';
import { Minus, Plus, Trash2 } from 'lucide-react';
import type { DishSummary } from '@twiggy/contracts';
import { useApp } from '../../state/AppState.js';
import { Spinner } from '../shared/bits.js';

/**
 * Add button that becomes a quantity stepper. Quantities always come from the
 * server cart, matched by dish id (never by name).
 */
export function AddControl({
  dish,
  lineId,
  compact = false,
}: {
  lineId?: string;
  dish: Pick<DishSummary, 'dish_id' | 'restaurant_id' | 'name' | 'eligible'>;
  compact?: boolean;
}) {
  const { cart, addDish, setLine, pendingDish, genieBusy, group } = useApp();
  const desired = useRef<{ id: string; qty: number } | null>(null);
  const [updating, setUpdating] = useState(false);
  const shared = group?.host && !group.status ? group : null;
  const self = shared?.people.find((p) => p.self)?.alias;
  const owns = (id: string) => !shared || (!!self && shared.items.some((i) => i.line_id === id && i.alias === self));
  const line = cart?.items.find((l) => (lineId ? l.line_id === lineId : l.dish_id === dish.dish_id && owns(l.line_id)));
  async function change(delta: number) {
    if (!line) return;
    if (desired.current) {
      if (desired.current.id === line.line_id && desired.current.qty > 0)
        desired.current.qty = Math.min(50, Math.max(0, desired.current.qty + delta));
      return;
    }
    const job = { id: line.line_id, qty: line.quantity + delta };
    desired.current = job;
    setUpdating(true);
    try {
      for (;;) {
        const target = job.qty;
        if (!(await setLine(job.id, target)) || !target || job.qty === target) break;
      }
    } finally {
      desired.current = null;
      setUpdating(false);
    }
  }
  if (line && !owns(line.line_id)) return <span className="qty-readonly">× {line.quantity}</span>;
  const lockedGroup = !!group && group.host && group.locked && !group.status;
  const busy = pendingDish === dish.dish_id;
  const disabled = !cart || genieBusy || lockedGroup || busy;
  const reason = genieBusy
    ? 'Genie is updating your bag'
    : lockedGroup
      ? 'Unlock the group cart to change items'
      : undefined;

  if (!dish.eligible)
    return (
      <button className="add-button" disabled aria-label={`${dish.name} is not available for you`}>
        Unavailable
      </button>
    );
  if (line)
    return (
      <div
        className={`quantity-control ${compact ? 'compact' : ''}`}
        aria-busy={updating}
        aria-label={`${dish.name} quantity`}
        role="group"
        title={reason}
      >
        <button
          aria-label={line.quantity === 1 ? `Remove ${dish.name}` : `Remove one ${dish.name}`}
          disabled={disabled}
          onClick={() => void change(-1)}
        >
          {line.quantity === 1 ? <Trash2 size={13} /> : <Minus size={14} />}
        </button>
        <span aria-live="polite">{line.quantity}</span>
        <button
          aria-label={`Add one ${dish.name}`}
          disabled={disabled || line.quantity >= 50}
          onClick={() => void change(1)}
        >
          <Plus size={14} />
        </button>
      </div>
    );
  return (
    <button
      className="add-button"
      disabled={disabled}
      title={reason}
      aria-label={`Add ${dish.name}`}
      onClick={() => void addDish(dish)}
    >
      {busy ? <Spinner label="Adding" /> : <Plus size={14} />} Add
    </button>
  );
}
