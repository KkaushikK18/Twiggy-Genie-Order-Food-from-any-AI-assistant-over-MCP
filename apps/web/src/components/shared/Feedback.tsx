import { CircleAlert, CircleCheck, Info } from 'lucide-react';
import { useApp } from '../../state/AppState.js';
import { Modal } from './Overlay.js';

export function Toasts() {
  const { toasts, announce } = useApp();
  return (
    <>
      <div className="toast-stack" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast-message toast-${t.tone}`}>
            {t.tone === 'error' ? <CircleAlert size={15} /> : t.tone === 'success' ? <CircleCheck size={15} /> : <Info size={15} />}
            {t.text}
          </div>
        ))}
      </div>
      <div className="sr-only" aria-live="polite">
        {announce}
      </div>
    </>
  );
}

export function ConfirmDialog() {
  const { confirmRequest: r, resolveConfirm } = useApp();
  if (!r) return null;
  return (
    <Modal label={r.title} onClose={() => resolveConfirm(false)} className="confirm-modal">
      <h2>{r.title}</h2>
      <p>{r.body}</p>
      <div className="modal-actions">
        <button className="secondary-button" onClick={() => resolveConfirm(false)} data-autofocus>
          {r.cancel ?? 'Cancel'}
        </button>
        <button className={r.tone === 'danger' ? 'danger-button' : 'primary-button'} onClick={() => resolveConfirm(true)}>
          {r.confirm}
        </button>
      </div>
    </Modal>
  );
}
