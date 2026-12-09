// People Data Labs provider definition (routed via Monid).
import { defineProvider } from '../contract.js';

export default defineProvider({
  id: 'pdl',
  name: 'People Data Labs',
  routing: 'monid',
  logoExt: 'svg',
  supportedInputs: ['email', 'phone', 'name', 'linkedin', 'description', 'handle', 'address'],
  directory: {
    description: 'Look up work history and contact details through an API.',
    action: 'Sign up',
    url: 'https://www.peopledatalabs.com/signup',
  },
  pricing: {
    kind: 'credits',
    label: 'People Data Labs via Monid',
    url: 'https://monid.ai',
    usdPerCredit: 0.28,
    matched: 1,
    no_match: 0,
  },
  extractFields(_profile, _ctx, { take, list, record, distinctValues, emailValues, contactValues, namedValues }) {
    const profiles = list(take('profiles')).map(record);
    return {
      Name: take('full_name'),
      'First name': take('first_name'),
      'Middle name': take('middle_name'),
      'Last name': take('last_name'),
      Location: take('location_name'),
      'Current role': take('job_title'),
      Company: take('job_company_name'),
      Bio: take('summary'),
      'Work history': take('experience'),
      Education: take('education'),
      Certifications: take('certifications'),
      Languages: take('languages'),
      'LinkedIn profile': take('linkedin_url') ?? profiles.find((entry) => entry.network === 'linkedin')?.url,
      'Also known as': distinctValues(take('name_aliases')),
      Email: emailValues(take('emails'), 'address', distinctValues(take('personal_emails'), take('recommended_personal_email')), take('work_email')),
      'Phone number': contactValues(take('phones'), 'number', take('phone_numbers'), take('mobile_phone')),
      'Social handles': namedValues({
        Twitter: distinctValues(take('twitter_username'), take('twitter_url')),
        GitHub: distinctValues(take('github_username'), take('github_url')),
        Facebook: distinctValues(take('facebook_username'), take('facebook_url')),
        Profiles: profiles.filter((entry) => entry.network !== 'linkedin'),
      }),
    };
  },
  extractAdditionalFields(raw, { content }) {
    return {
      Interests: content(raw.interests),
      Birthday: content(raw.birth_date),
      'Address history': content(raw.street_addresses),
      'Also known as': content(raw.name_aliases),
      'Employer domains': content(raw.job_company_website),
      'Personal life': content(raw.languages),
    };
  },
});
