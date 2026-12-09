// Hunter provider definition (routed via Monid).
import { defineProvider } from '../contract.js';

export default defineProvider({
  id: 'hunterio',
  name: 'Hunter',
  routing: 'monid',
  logoExt: 'png',
  treatsWebmailAsNoMatch: true,
  supportedInputs: ['email', 'linkedin'],
  directory: {
    description: 'Find and verify professional email addresses.',
    action: 'Sign up',
    url: 'https://hunter.io/users/sign_up',
  },
  pricing: {
    kind: 'credits',
    label: 'Hunter via Monid',
    url: 'https://monid.ai',
    usdPerCredit: 0.0049,
    matched: 1,
    no_match: 0,
  },
  extractFields(_profile, _ctx, { take, joinedLocation, linkedInHandleValue, namedValues }) {
    return {
      Name: take('name', 'fullName'),
      'First name': take('name', 'givenName'),
      'Last name': take('name', 'familyName'),
      Location: take('location') || joinedLocation(take('geo', 'city'), take('geo', 'country')),
      'Current role': take('employment', 'title'),
      Company: take('employment', 'name'),
      Bio: take('bio'),
      'LinkedIn profile': linkedInHandleValue(take('linkedin', 'handle')),
      'Profile photo': take('avatar') ?? take('gravatar', 'avatar'),
      Email: take('email'),
      'Phone number': take('phone'),
      'Social handles': namedValues({
        Twitter: take('twitter', 'handle'),
        GitHub: take('github', 'handle'),
        Facebook: take('facebook', 'handle'),
      }),
    };
  },
  extractAdditionalFields(raw, { content, record }) {
    return {
      'Employer domains': content(record(raw.employment).domain),
    };
  },
});
