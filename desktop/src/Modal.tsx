import {useEffect, useRef, type ReactNode} from 'react';
import {X} from 'lucide-react';

export function Modal({children, onClose, label='详细信息'}: {children: ReactNode; onClose: () => void; label?: string}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const element = dialog.current!;
    const previous = document.activeElement as HTMLElement | null;
    element.showModal();
    return () => {
      element.close();
      previous?.focus();
    };
  }, []);
  return <dialog ref={dialog} className="modal" aria-label={label}
    onCancel={event => {event.preventDefault(); close.current();}}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const bounds = event.currentTarget.getBoundingClientRect();
      if (event.clientX < bounds.left || event.clientX > bounds.right ||
          event.clientY < bounds.top || event.clientY > bounds.bottom) close.current();
    }}>
    <button className="close" aria-label="关闭对话框" onClick={onClose}><X size={18}/></button>
    {children}
  </dialog>;
}
