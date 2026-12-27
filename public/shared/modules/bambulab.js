// Bambu Lab 3D printers: progress, time left, layers, temperatures and filament, read from the
// printer in the home network (src/providers/bambulab.js).

export default {
  type: 'bambulab',
  label: 'Bambu Lab (3D printer)',
  description: 'What your Bambu Lab printer is doing: progress, time left, layer, temperatures and AMS filament – directly from the printer in your network',
  defaultRegion: 'bottom_right',
  defaultTitle: '3D printer',
  refresh: 10,
  fields: [
    { key: 'printers', label: 'Printers', type: 'list', itemLabel: 'Printer', default: [], fields: [
      { key: 'name', label: 'Name', type: 'text', default: '', placeholder: 'P1S' },
      { key: 'host', label: 'IP address', type: 'text', default: '', secret: true, placeholder: '192.168.1.50',
        help: 'On the printer: Settings → Network (WLAN). Best give the printer a fixed address in your router.' },
      { key: 'serial', label: 'Serial number', type: 'text', default: '', secret: true, placeholder: '01P00A123456789',
        help: 'On the printer: Settings → Device, or in Bambu Studio and Bambu Handy under the device information.' },
      { key: 'code', label: 'Access code', type: 'text', default: '', secret: true, placeholder: '12345678',
        help: 'On the printer in the network settings (WLAN or LAN only). LAN only mode does not have to be on. The mirror only reads, it never controls the printer.' },
      { key: 'insecure', label: 'Skip the certificate check', type: 'bool', default: false,
        help: 'Only if the mirror reports that the certificate could not be verified, e.g. with a very new model.' },
      { key: 'enabled', label: 'Enabled', type: 'bool', default: true },
    ] },
    { key: 'showTitle', label: 'Name of the print', type: 'bool', default: true },
    { key: 'showFinish', label: 'Time of completion', type: 'bool', default: true },
    { key: 'showLayers', label: 'Layers', type: 'bool', default: true },
    { key: 'showTemps', label: 'Temperatures', type: 'bool', default: true },
    { key: 'showFilament', label: 'Filament (AMS and external spool)', type: 'bool', default: true },
    { key: 'showFaults', label: 'Error messages of the printer', type: 'bool', default: true },
    { key: 'hideOffline', label: 'Hide printers that are switched off', type: 'bool', default: false },
  ],
};
