import React, { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useSuppressNativeOverlay } from '../browser/browser-store';
import { CustomApisSection } from '../settings/CustomApisSection';

export const CustomApiDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  useSuppressNativeOverlay(true);
  const sheet = useRef<HTMLDivElement>(null);
  useEffect(() => {
    (sheet.current?.querySelector<HTMLElement>('.custom-api-editor input:not(:disabled)') ?? sheet.current)?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return createPortal(
    <div className="modal-overlay">
      <div ref={sheet} className="modal custom-api-dialog" role="dialog" aria-modal="true" aria-label="Custom APIs" tabIndex={-1}>
        <div className="modal-header">
          <div className="modal-title">Custom APIs</div>
          <button type="button" className="btn-icon" aria-label="Close" title="Close" onClick={onClose}><X size={16} /></button>
        </div>
        <div className="modal-body"><CustomApisSection startWithNew /></div>
      </div>
    </div>,
    document.body,
  );
};
