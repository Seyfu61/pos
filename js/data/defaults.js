// Voreinstellungen – alles lässt sich in der App unter "Einstellungen" ändern.

export const DEFAULT_SETTINGS = {
  shop: {
    name: 'Pizza Haus & mehr',
    line1: 'Steintorstraße 1b',
    line2: '37124 Rosdorf',
    phone: '05509 999440',
    taxId: '', // Steuernummer oder USt-IdNr., erscheint auf dem Bon
    footer: 'Vielen Dank für Ihre Bestellung!\nGuten Appetit!',
  },
  printer: {
    // none    – nur Vorschau am Bildschirm
    // webprnt – Star WebPRNT direkt an die IP-Adresse des Druckers
    // browser – App "Star webPRNT Browser" (Bluetooth / USB / LAN)
    // system  – Druckdialog des iPads (AirPrint)
    driver: 'none',
    host: '',
    https: false,
    paper: 80, // Papierbreite in mm (mC-Print3: 80, mC-Print2: 58)
    drawer: false, // Kassenschublade bei Barzahlung öffnen
    printCustomer: true,
    customerCopies: 2, // Anzahl Kundenbons je Bestellung
    printKitchen: true,
    kitchenSize: 'large', // Schrift der Küchenbons: normal | large | xlarge
    mapsQr: true, // QR-Code mit der Route zur Lieferadresse auf dem Kundenbon
    mapsProvider: 'apple', // apple | google
  },
  ui: {
    numpad: true, // Nummernfeld an der Kasse einblenden
    customerField: 'all', // Kundensuche: all | nr | name | address | phone
  },
  order: {
    defaultType: 'delivery',
    deliveryFees: [180, 250, 350], // Schnellauswahl in Cent
    // Liefergebiete: Lieferkosten werden beim Auswählen des Kunden anhand seines Ortes gesetzt.
    zones: [
      { fee: 180, places: ['Sieboldshausen', 'Niedernjesa', 'Dramfeld', 'Obernjesa', 'Stockhausen', 'Kleinschneen'] },
      { fee: 250, places: [] },
      { fee: 350, places: [] },
    ],
    deliveryTax: 7,
    // Zielzeit bis die Bestellung raus ist (Minuten ab Eingang), "bald fällig" ab so vielen Minuten vorher
    prepMinutes: { delivery: 45, pickup: 20 },
    soonMinutes: 10,
    halfPrice: 'max', // Preis bei halb/halb: 'max' = teurere Hälfte, 'avg' = Durchschnitt
    halfExtraPrice: 'full', // Extra auf nur einer Hälfte: 'full' = voller Preis, 'half' = halber Preis
  },
};

export function mergeSettings(saved) {
  const out = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  for (const section of Object.keys(out)) Object.assign(out[section], saved?.[section] ?? {});
  // Stände aus früheren Versionen angleichen: alte Vorgabe der Lieferkosten, entfallene Bestellart "Im Haus".
  if (out.order.deliveryFees.join() === '0,100,200,300') out.order.deliveryFees = [...DEFAULT_SETTINGS.order.deliveryFees];
  if (!['delivery', 'pickup'].includes(out.order.defaultType)) out.order.defaultType = 'delivery';
  return out;
}
