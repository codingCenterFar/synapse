import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { useRef, type ReactNode, type RefObject } from 'react';

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  children: ReactNode;
  className?: string;
  initialFocus?: RefObject<HTMLElement>;
}

export function Modal({ open, onClose, title, description, children, className = '', initialFocus }: ModalProps) {
  const opener = useRef<HTMLElement | null>(null);
  return <Dialog.Root open={open} onOpenChange={value => { if (!value) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="ui-modal-overlay"/>
      <Dialog.Content
        className={`ui-modal ${className}`}
        {...(!description ? { 'aria-describedby': undefined } : {})}
        onKeyDownCapture={event => {
          // Focus can arrive before the portal's dismiss layer has installed
          // its Escape listener. Let nested pickers and IMEs handle their own key.
          if (event.key !== 'Escape' || event.defaultPrevented || event.nativeEvent.isComposing) return;
          const target = event.target;
          if (!(target instanceof Element) || target.closest('[role="dialog"]') !== event.currentTarget ||
            target.closest('select,[role="listbox"],[aria-expanded="true"]')) return;
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }}
        onOpenAutoFocus={event => {
          opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          if (initialFocus?.current) {
            event.preventDefault();
            initialFocus.current.focus();
          }
        }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          // A successful navigation or validation jump may have already focused its destination.
          if (document.activeElement === document.body && opener.current?.isConnected) {
            opener.current.focus({ preventScroll: true });
          }
        }}>
        <div className="ui-modal-heading">
          <Dialog.Title>{title}</Dialog.Title>
          <Dialog.Close asChild>
            <button type="button" className="icon-button" aria-label="关闭对话框"><X size={20}/></button>
          </Dialog.Close>
        </div>
        {description && <Dialog.Description className="ui-modal-description">{description}</Dialog.Description>}
        {children}
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}
export default Modal;
