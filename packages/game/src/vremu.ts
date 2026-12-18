// ?vremu: an emulated headset, for working on the headset game (three/vr.ts) without one on. It installs Meta's
// WebXR emulation runtime (iwer) as navigator.xr with a Quest 3's shape, so "Enter VR" appears in a desktop browser
// and the two eyes are drawn side by side on the page. The device is window.xrDevice: move the head and hands and
// press the controllers' buttons from the console, for example
//   xrDevice.position.set(0, 1.6, 0)
//   xrDevice.controllers.right.updateButtonValue('trigger', 1)
//   xrDevice.controllers.left.updateAxes('thumbstick', 0, -1)
// It is a chunk of its own, fetched only with ?vremu.

import { metaQuest3, XRDevice } from 'iwer';

export function installHeadset(): void {
  const device = new XRDevice(metaQuest3, { stereoEnabled: true });
  // A desktop browser has a WebXR of its own, with no headset behind it; this takes its place.
  device.installRuntime({ forceInstall: true });
  (window as Window & { xrDevice?: XRDevice }).xrDevice = device;
}
