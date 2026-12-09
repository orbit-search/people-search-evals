// Data Legion provider definition (routed via Monid).
import { defineProvider } from '../contract.js';

export default defineProvider({
  id: 'datalegion',
  name: 'Data Legion',
  routing: 'monid',
  logoExt: 'png',
  supportedInputs: ['email', 'phone', 'linkedin', 'name', 'description', 'address'],
  directory: {
    description: 'Enrich business records with person and company data.',
    action: 'Get API access',
    url: 'https://www.datalegion.ai/sign-up',
  },
  pricing: {
    kind: 'credits',
    label: 'Data Legion via Monid',
    url: 'https://monid.ai',
    usdPerCredit: 0.01,
    matched: 1,
    no_match: 0,
    matchedByType: { address: 5 },
  },
  extractFields(_profile, _ctx, { take, list, record, joinedLocation, contactValues, distinctValues }) {
    return {
      Name: take('full_name'),
      'First name': take('first_name'),
      'Last name': take('last_name'),
      Location: joinedLocation(take('city'), take('state'), take('country')),
      'Current role': take('job_title'),
      Company: take('company_name'),
      Bio: take('summary', 'cleaned'),
      'LinkedIn profile': take('linkedin_url'),
      Languages: take('languages'),
      'Work history': take('experience'),
      Education: take('education'),
      Email: contactValues(take('emails'), 'address', take('work_email')),
      'Phone number': contactValues(take('phones'), 'number', take('mobile_phone')),
      'Social handles': distinctValues(
        take('social_profiles'),
        list(take('socials')).map(record).filter((entry) => entry.network !== 'linkedin'),
      ),
    };
  },
  extractAdditionalFields(raw, { content }) {
    return { 'Personal life': content(raw.languages) };
  },
});
