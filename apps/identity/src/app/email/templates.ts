import type { Locale, SuspensionReason } from '@borrowbox/contracts';
import { renderEmail, type RenderedEmail } from '@borrowbox/mailer';

/** Identity's account-security emails (ADR-0016), in the account's language. */

export function verifyEmailMessage(
  locale: Locale,
  name: string,
  url: string,
): RenderedEmail {
  return renderEmail(
    locale === 'el'
      ? {
          subject: 'Επιβεβαίωσε τη διεύθυνση email σου',
          greeting: `Γεια σου ${name},`,
          paragraphs: [
            'Επιβεβαίωσε ότι αυτή είναι η διεύθυνση email σου, για να μπορείς να καταχωρείς αντικείμενα και να κάνεις κρατήσεις στο BorrowBox.',
            'Ο σύνδεσμος λειτουργεί μία φορά, για 24 ώρες.',
          ],
          action: { label: 'Επιβεβαίωση email', url },
          footer:
            'Λαμβάνεις αυτό το email επειδή δημιουργήθηκε λογαριασμός στο BorrowBox με αυτή τη διεύθυνση. Αν δεν ήσουν εσύ, μπορείς να το αγνοήσεις.',
        }
      : {
          subject: 'Confirm your email address',
          greeting: `Hi ${name},`,
          paragraphs: [
            'Please confirm that this is your email address, so you can list items and make bookings on BorrowBox.',
            'The link works once, for 24 hours.',
          ],
          action: { label: 'Confirm email', url },
          footer:
            "You got this email because a BorrowBox account was created with this address. If it wasn't you, you can ignore it.",
        },
  );
}

export function resetPasswordMessage(
  locale: Locale,
  name: string,
  url: string,
): RenderedEmail {
  return renderEmail(
    locale === 'el'
      ? {
          subject: 'Νέος κωδικός για το BorrowBox',
          greeting: `Γεια σου ${name},`,
          paragraphs: [
            'Ζητήθηκε νέος κωδικός για τον λογαριασμό σου στο BorrowBox. Για να τον ορίσεις, πάτησε τον παρακάτω σύνδεσμο.',
            'Ο σύνδεσμος λειτουργεί μία φορά, για 10 λεπτά. Μόλις ορίσεις νέο κωδικό, θα αποσυνδεθείς από όλες τις συσκευές.',
          ],
          action: { label: 'Ορισμός νέου κωδικού', url },
          footer:
            'Αν δεν το ζήτησες εσύ, αγνόησε αυτό το email: ο κωδικός σου δεν αλλάζει.',
        }
      : {
          subject: 'Choose a new BorrowBox password',
          greeting: `Hi ${name},`,
          paragraphs: [
            'Someone asked for a new password for your BorrowBox account. To choose one, use the link below.',
            'The link works once, for 10 minutes. Once you choose a new password, you are signed out on every device.',
          ],
          action: { label: 'Choose a new password', url },
          footer:
            "If you didn't ask for this, you can ignore this email: your password stays the same.",
        },
  );
}

/**
 * After a password change (the other sessions are signed out) or a reset
 * (every session is). `url` leads to asking for a reset link.
 */
export function passwordChangedMessage(
  locale: Locale,
  name: string,
  url: string,
  how: 'changed' | 'reset',
): RenderedEmail {
  return renderEmail(
    locale === 'el'
      ? {
          subject: 'Ο κωδικός σου στο BorrowBox άλλαξε',
          greeting: `Γεια σου ${name},`,
          paragraphs: [
            how === 'reset'
              ? 'Ο κωδικός του λογαριασμού σου στο BorrowBox μόλις άλλαξε και αποσυνδέθηκες από όλες τις συσκευές.'
              : 'Ο κωδικός του λογαριασμού σου στο BorrowBox μόλις άλλαξε και οι άλλες συσκευές σου αποσυνδέθηκαν.',
            'Αν δεν ήσουν εσύ, ζήτησε αμέσως νέο κωδικό από τον παρακάτω σύνδεσμο.',
          ],
          action: { label: 'Ζήτησε νέο κωδικό', url },
          footer: 'Αυτή είναι μια ειδοποίηση ασφαλείας για τον λογαριασμό σου.',
        }
      : {
          subject: 'Your BorrowBox password was changed',
          greeting: `Hi ${name},`,
          paragraphs: [
            how === 'reset'
              ? 'The password of your BorrowBox account was just changed, and you were signed out on every device.'
              : 'The password of your BorrowBox account was just changed, and your other devices were signed out.',
            "If this wasn't you, ask for a new password straight away with the link below.",
          ],
          action: { label: 'Ask for a new password', url },
          footer: 'This is a security notice about your account.',
        },
  );
}

const SUSPENSION_REASON_TEXT: Record<
  SuspensionReason,
  { el: string; en: string }
> = {
  FRAUD: { el: 'απάτη ή εξαπάτηση', en: 'fraud or deception' },
  ABUSE: { el: 'προσβλητική συμπεριφορά', en: 'abusive behaviour' },
  SPAM: { el: 'ανεπιθύμητα μηνύματα', en: 'spam' },
  PROHIBITED_ITEMS: {
    el: 'αντικείμενα που δεν επιτρέπονται',
    en: 'items that are not allowed',
  },
  OTHER: { el: 'παραβίαση των όρων', en: 'breaking the terms' },
};

/**
 * An admin suspended the account (ADR-0031): the statement of reasons the
 * EU's Digital Services Act asks for (why, until when, how to object).
 */
export function suspendedMessage(
  locale: Locale,
  name: string,
  reason: SuspensionReason,
  note: string,
  until: Date | null,
): RenderedEmail {
  const when = until
    ? until.toLocaleString(locale === 'el' ? 'el-GR' : 'en-GB', {
        timeZone: 'Europe/Athens',
        dateStyle: 'long',
        timeStyle: 'short',
      })
    : null;
  return renderEmail(
    locale === 'el'
      ? {
          subject: 'Ο λογαριασμός σου στο BorrowBox ανεστάλη',
          greeting: `Γεια σου ${name},`,
          paragraphs: [
            `Ο λογαριασμός σου ανεστάλη λόγω: ${SUSPENSION_REASON_TEXT[reason].el}.`,
            `Εξήγηση: ${note}`,
            when
              ? `Η αναστολή ισχύει έως ${when}. Ως τότε δεν μπορείς να συνδεθείς.`
              : 'Η αναστολή ισχύει μέχρι να την άρουμε. Ως τότε δεν μπορείς να συνδεθείς.',
            'Οι κρατήσεις σου που δεν είχαν ξεκινήσει ακυρώθηκαν. Αν διαφωνείς ή χρειάζεσαι τα δεδομένα σου, απάντησε σε αυτό το email.',
          ],
          footer: 'Αυτή είναι μια ειδοποίηση για τον λογαριασμό σου.',
        }
      : {
          subject: 'Your BorrowBox account is suspended',
          greeting: `Hi ${name},`,
          paragraphs: [
            `Your account was suspended for ${SUSPENSION_REASON_TEXT[reason].en}.`,
            `Explanation: ${note}`,
            when
              ? `The suspension lasts until ${when}. Until then you can't sign in.`
              : "The suspension lasts until we lift it. Until then you can't sign in.",
            'Your bookings that had not started were cancelled. If you disagree, or need your data, reply to this email.',
          ],
          footer: 'This is a notice about your account.',
        },
  );
}

/** An admin lifted the suspension before its end (ADR-0031). */
export function unsuspendedMessage(
  locale: Locale,
  name: string,
  url: string,
): RenderedEmail {
  return renderEmail(
    locale === 'el'
      ? {
          subject: 'Η αναστολή του λογαριασμού σου άρθηκε',
          greeting: `Γεια σου ${name},`,
          paragraphs: [
            'Η αναστολή του λογαριασμού σου στο BorrowBox άρθηκε. Μπορείς να συνδεθείς ξανά.',
          ],
          action: { label: 'Σύνδεση', url },
          footer: 'Αυτή είναι μια ειδοποίηση για τον λογαριασμό σου.',
        }
      : {
          subject: 'Your BorrowBox account is no longer suspended',
          greeting: `Hi ${name},`,
          paragraphs: [
            'The suspension of your BorrowBox account was lifted. You can sign in again.',
          ],
          action: { label: 'Sign in', url },
          footer: 'This is a notice about your account.',
        },
  );
}
