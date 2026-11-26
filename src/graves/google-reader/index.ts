import { GraveApp } from '../../ui/GraveOverlay';
import { GoogleReader } from './GoogleReader';

let reader: GoogleReader | null = null;

const googleReader: GraveApp = {
  compactHeader: true,
  async mount(container: HTMLElement): Promise<void> {
    reader = new GoogleReader(container);
    await reader.mount();
  },
  dispose(): void {
    reader?.dispose();
    reader = null;
  },
};

export default googleReader;
