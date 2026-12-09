/** Database rules for a customer's DNI, phone and possible duplicates, and their Spanish text. */
const CUSTOMER_DATA_ERRORS: ReadonlyArray<readonly [databaseMessage: string, message: string]> = [
  ['Customer document must contain 8 digits', 'El DNI debe contener 8 dígitos.'],
  [
    'Customer phone must contain 9 digits and start with 9',
    'El teléfono debe contener 9 dígitos e iniciar en 9.',
  ],
  [
    'Possible duplicate customer requires a confirmation reason',
    'Hay clientes parecidos ya registrados. Revisá las coincidencias e indicá el motivo para registrarlo igual.',
  ],
  [
    'Duplicate confirmation reason must contain between 5 and 500 characters',
    'El motivo debe tener entre 5 y 500 caracteres.',
  ],
];

/** Spanish message for a customer data rule raised by the database, or null for any other error. */
export function customerDataErrorMessage(databaseMessage: string): string | null {
  return CUSTOMER_DATA_ERRORS.find(([rule]) => databaseMessage.includes(rule))?.[1] ?? null;
}
