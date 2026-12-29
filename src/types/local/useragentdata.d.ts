// navigator.userAgentData is not part of lib.dom
import type { NavigatorUAData } from '../../fpd/sua.ts';

declare global {
  interface Navigator {
    userAgentData?: NavigatorUAData;
  }
}
