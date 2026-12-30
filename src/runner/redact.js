/** Builds a function that hides saved passwords in anything Hearth writes, in the forms they usually leak in. */
export function redactor(secrets) {
  const forms = new Set();
  for (const secret of secrets) {
    if (!secret || secret.length < 4) continue;
    forms.add(secret);
    forms.add(JSON.stringify(secret).slice(1, -1));
    forms.add(JSON.stringify(JSON.stringify(secret).slice(1, -1)).slice(1, -1));
    forms.add(encodeURIComponent(secret));
    if (secret.length >= 6) {
      const base64 = Buffer.from(secret).toString('base64');
      for (const form of [base64, base64.replace(/=+$/, ''), Buffer.from(secret).toString('base64url')]) forms.add(form);
    }
  }
  const ordered = [...forms].sort((a, b) => b.length - a.length);
  return (text) => ordered.reduce((result, form) => result.replaceAll(form, '•••••'), String(text ?? ''));
}
