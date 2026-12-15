import * as Tooltip from '@radix-ui/react-tooltip';
import type { ReactElement } from 'react';
export function Tip({ label, children }: { label: string; children: ReactElement }) {
  return <Tooltip.Root>
    <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
    <Tooltip.Portal>
      <Tooltip.Content className="ui-tooltip" sideOffset={7}>{label}<Tooltip.Arrow/></Tooltip.Content>
    </Tooltip.Portal>
  </Tooltip.Root>;
}
export default Tip;
