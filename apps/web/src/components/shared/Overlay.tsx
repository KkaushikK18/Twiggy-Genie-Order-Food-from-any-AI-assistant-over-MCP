import { useEffect, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';
let locks = 0;

/** Focus trap, Escape to close, focus restoration and scroll lock for any overlay. */
function useDialogBehaviour(ref: React.RefObject<HTMLElement | null>, onClose: () => void, initialFocus = true) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const el = ref.current;
    if (initialFocus && el) {
      const target = el.querySelector<HTMLElement>('[data-autofocus]') ?? el.querySelector<HTMLElement>(FOCUSABLE);
      (target ?? el).focus({ preventScroll: true });
    }
    locks++;
    document.documentElement.classList.add('scroll-locked');
    const onKey = (e: KeyboardEvent) => {
      if (!el || !el.contains(document.activeElement) && document.activeElement !== document.body) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        closeRef.current();
      }
      if (e.key === 'Tab') {
        const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((x) => x.offsetParent !== null);
        if (!items.length) return;
        const first = items[0]!;
        const last = items[items.length - 1]!;
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      if (--locks === 0) document.documentElement.classList.remove('scroll-locked');
      previous?.focus?.({ preventScroll: true });
    };
  }, []);
}

export function Sheet({
  label,
  onClose,
  children,
  className = '',
  wide = false,
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  wide?: boolean;
}) {
  const ref = useRef<HTMLElement>(null);
  useDialogBehaviour(ref, onClose);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section ref={ref} className={`sheet ${wide ? 'sheet-wide' : ''} ${className}`} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        {children}
      </section>
    </div>
  );
}

export function Modal({
  label,
  onClose,
  children,
  className = '',
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  useDialogBehaviour(ref, onClose);
  return (
    <div className="modal-backdrop centered" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section ref={ref} className={`modal ${className}`} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}>
        {children}
      </section>
    </div>
  );
}

export function CloseButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button className="close-panel" onClick={onClick} aria-label={label}>
      <X size={18} />
    </button>
  );
}
