// Apollo provider definition (routed via Monid).
import { defineProvider } from '../contract.js';

export default defineProvider({
  id: 'apollo',
  name: 'Apollo',
  routing: 'monid',
  logoExt: 'svg',
  supportedInputs: ['email', 'linkedin', 'name', 'description'],
  directory: {
    description: 'Find sales contacts and the companies they work for.',
    action: 'Sign up',
    url: 'https://www.apollo.io/',
  },
  pricing: {
    kind: 'credits',
    label: 'Apollo via Monid',
    url: 'https://monid.ai',
    usdPerCredit: 0.026,
    matched: 1,
    no_match: 0,
    matchedByType: { description: 0 },
  },
  extractFields(_profile, _ctx, { take, joinedLocation, emailValues, distinctValues, namedValues }) {
    return {
      Name: take('name'),
      'First name': take('first_name'),
      'Last name': take('last_name'),
      Location: joinedLocation(take('city'), take('state'), take('country')),
      'Current role': take('title'),
      Company: take('organization', 'name'),
      'Work history': take('employment_history'),
      'LinkedIn profile': take('linkedin_url'),
      'Profile photo': take('photo_url'),
      Email: emailValues(take('emails'), 'email', take('personal_emails'), take('email')),
      'Phone number': distinctValues(take('phone_numbers')),
      'Social handles': namedValues({
        Twitter: take('twitter_url'),
        GitHub: take('github_url'),
        Facebook: take('facebook_url'),
      }),
    };
  },
  extractAdditionalFields(raw, { content, record }) {
    return {
      'Employer domains': content(record(raw.organization).primary_domain),
    };
  },
});
