import type { ComponentChildren } from 'preact';
import { IconX } from './Icons.tsx';

export interface ModalProps {
  onClose: () => void;
  narrow?: boolean;
  title?: string;
  eyebrow?: string;
  subtitle?: string;
  headerRight?: ComponentChildren;
  bodyClass?: string;
  children: ComponentChildren;
}

export function Modal({
  onClose,
  narrow = false,
  title,
  eyebrow,
  subtitle,
  headerRight,
  bodyClass = '',
  children,
}: ModalProps) {
  return (
    <div class="shelf-modal-backdrop" onClick={onClose}>
      <div
        class={`shelf-modal ${narrow ? 'narrow' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        {(title || eyebrow || subtitle || headerRight) && (
          <div class="shelf-modal-head">
            <div class="u-flex1">
              {eyebrow && <div class="u-fs11 u-muted">{eyebrow}</div>}
              {title && (
                <h2 class={`u-modal-title u-trunc ${eyebrow ? 'u-mt2' : ''}`}>{title}</h2>
              )}
              {subtitle && <div class="u-fs115 u-muted u-mt2">{subtitle}</div>}
            </div>
            {headerRight ?? (
              <button class="btn btn-ghost btn-icon u-shrink0" title="關閉" onClick={onClose}>
                <IconX size={14} />
              </button>
            )}
          </div>
        )}
        <div class={`shelf-modal-body ${bodyClass}`}>{children}</div>
      </div>
    </div>
  );
}
