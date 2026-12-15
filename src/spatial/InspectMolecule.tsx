import { lazy, Suspense, useState } from 'react';
import { Box } from 'lucide-react';
import { Modal } from '../components/ui/Modal';

const SpatialViewer = lazy(() => import('./SpatialViewer'));

export function InspectMolecule({
  smiles,
  name,
  label = '三维观察',
  className = '',
}: {
  smiles: string;
  name: string;
  label?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        className={'inspect-molecule ' + className}
        type="button"
        aria-label={'查看三维结构：' + name}
        title={'查看三维结构 · ' + name}
        onClick={() => setOpen(true)}
      >
        <Box size={15} />
        {label}
      </button>
      {open && (
        <Modal open title={name + ' · 三维观察'} className="spatial-modal" onClose={() => setOpen(false)}>
          <Suspense fallback={<p role="status">正在准备三维观察器…</p>}>
            <SpatialViewer smiles={smiles} name={name} expanded />
          </Suspense>
        </Modal>
      )}
    </>
  );
}
