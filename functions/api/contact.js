import { handleContact } from '../../server/contact.mjs';

export const onRequest = context => handleContact(context);
