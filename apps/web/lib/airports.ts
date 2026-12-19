/** Airports offered as suggestions in the search form. Any 3-letter IATA code can still be typed. */
export const AIRPORTS: Array<[code: string, city: string]> = [
  ['DXB', 'Dubai'], ['AUH', 'Abu Dhabi'], ['SHJ', 'Sharjah'], ['MAA', 'Chennai'], ['BOM', 'Mumbai'], ['DEL', 'Delhi'], ['BLR', 'Bengaluru'],
  ['HYD', 'Hyderabad'], ['COK', 'Kochi'], ['LHR', 'London Heathrow'], ['CDG', 'Paris'], ['KHI', 'Karachi'], ['LHE', 'Lahore'], ['MNL', 'Manila'],
  ['CAI', 'Cairo'], ['RUH', 'Riyadh'], ['JED', 'Jeddah'], ['DOH', 'Doha'], ['MCT', 'Muscat'], ['IST', 'Istanbul'], ['SIN', 'Singapore'],
  ['BKK', 'Bangkok'], ['CMB', 'Colombo'], ['DAC', 'Dhaka'], ['KTM', 'Kathmandu'], ['JFK', 'New York JFK'],
];
export const cityOf = (code: string) => AIRPORTS.find(([c]) => c === code.toUpperCase())?.[1];
