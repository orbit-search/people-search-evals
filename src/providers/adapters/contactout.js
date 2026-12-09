// ContactOut provider definition (routed via Monid).
import { defineProvider } from '../contract.js';

export default defineProvider({
  id: 'contactout',
  name: 'ContactOut',
  routing: 'monid',
  logoExt: 'png',
  supportedInputs: ['email', 'phone', 'linkedin', 'name', 'description'],
  directory: {
    description: 'Look up email addresses and phone numbers for outreach.',
    action: 'Sign up',
    url: 'https://contactout.com/register?from=home',
  },
  pricing: {
    kind: 'credits',
    label: 'ContactOut via Monid',
    url: 'https://monid.ai',
    usdPerCredit: 0.02,
    matched: 1,
    no_match: 0,
  },
  extractFields(profile, _ctx, { take, list, record, emailValues, distinctValues, namedValues }) {
    const current = list(profile.experience).map(record).find((role) => role.is_current === true);
    return {
      Name: take('full_name') || take('fullName'),
      Location: take('location'),
      'Current role': take('title') ?? current?.title,
      Company: take('company', 'name'),
      Bio: take('summary'),
      'Work history': take('experience'),
      Education: take('education'),
      Certifications: take('certifications'),
      Languages: take('languages'),
      'LinkedIn profile': take('url') ?? take('linkedinUrl'),
      'Profile photo': take('profile_picture_url') ?? take('profilePictureUrl'),
      Email: emailValues(take('email'), 'email', take('personal_email'), take('workEmail'), take('work_email')),
      'Phone number': distinctValues(take('phone')),
      'Social handles': namedValues({ GitHub: take('github'), Twitter: take('twitter') }),
      'Public work': namedValues({ Publications: take('publications'), Projects: take('projects') }),
    };
  },
  extractAdditionalFields(raw, { content }) {
    return { 'Personal life': content(raw.languages) };
  },
});
