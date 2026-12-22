import { Minus, Plus, Trash2 } from 'lucide-react';
import type { DishSummary } from '@twiggy/contracts';
import { useApp } from '../../state/AppState.js';
import { Spinner } from '../shared/bits.js';

/**
 * Add button that becomes a quantity stepper. Quantities always come from the
 * server cart, matched by dish id (never by name).
 */
export function AddControl({ dish, compact = false }: { dish: Pick<DishSummary, 'dish_id' | 'restaurant_id' | 'name' | 'eligible'>; compact?: boolean }) {
  const { cart, addDish, setLine, pendingDish, genieBusy, group } = useApp();
  const line = cart?.items.find((l) => l.dish_id === dish.dish_id);
  const lockedGroup = !!group && group.host && group.locked && !group.status;
  const busy = pendingDish === dish.dish_id;
  const disabled = genieBusy || lockedGroup || busy;
  const reason = genieBusy ? 'Genie is updating your bag' : lockedGroup ? 'Unlock the group cart to change items' : undefined;

  if (!dish.eligible)
    return (
      <button className="add-button" disabled aria-label={`${dish.name} is not available for you`}>
        Unavailable
      </button>
    );
  if (line)
    return (
      <div className={`quantity-control ${compact ? 'compact' : ''}`} aria-label={`${dish.name} quantity`} role="group" title={reason}>
        <button
          aria-label={line.quantity === 1 ? `Remove ${dish.name}` : `Remove one ${dish.name}`}
          disabled={disabled}
          onClick={() => void setLine(line.line_id, line.quantity - 1)}
        >
          {line.quantity === 1 ? <Trash2 size={13} /> : <Minus size={14} />}
        </button>
        <span aria-live="polite">{line.quantity}</span>
        <button aria-label={`Add one ${dish.name}`} disabled={disabled || line.quantity >= 50} onClick={() => void setLine(line.line_id, line.quantity + 1)}>
          <Plus size={14} />
        </button>
      </div>
    );
  return (
    <button className="add-button" disabled={disabled} title={reason} aria-label={`Add ${dish.name}`} onClick={() => void addDish(dish)}>
      {busy ? <Spinner label="Adding" /> : <Plus size={14} />} Add
    </button>
  );
}
