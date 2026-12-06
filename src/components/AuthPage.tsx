import { Authenticator } from '@aws-amplify/ui-react';
import { I18n } from 'aws-amplify/utils';
import { AtSign, BellRing, CalendarRange, Lock, Mic, Sparkles, Users } from 'lucide-react';
import { latestChange } from '../docs/latest';
import { BrandMark } from './BrandMark';

// Friendlier wording for Amplify's built-in form.
I18n.setLanguage('en');
I18n.putVocabulariesForLanguage('en', {
  'Sign In': 'Sign in',
  'Sign in': 'Sign in',
  'Create Account': 'Create account',
  'Creating Account': 'Creating account',
  'Signing in': 'Signing in',
  'Sign In with Google': 'Continue with Google',
  'Sign Up with Google': 'Continue with Google',
  'Forgot your password?': 'Forgot password?',
  'Reset Password': 'Reset password',
  'Reset your password': 'Reset your password',
  'Back to Sign In': 'Back to sign in',
  'Confirm Password': 'Confirm password',
  'Enter your Email': 'you@example.com',
  'Enter your Password': 'Your password',
  'Please confirm your Password': 'Type it again',
  'Confirm Sign Up': 'Check your email',
  or: 'or use email',
});

const FEATURES = [
  { icon: Users, text: 'One shared list for your family, private to the people you invite' },
  { icon: AtSign, text: 'Comment on any task and @mention each other' },
  { icon: BellRing, text: 'Get notified on your phone when something changes' },
  { icon: CalendarRange, text: 'Plan your week around your Google Calendar' },
  { icon: Mic, text: 'Add tasks and notes by voice' },
  { icon: Sparkles, text: 'AI help only when you tap for it' },
];

const formFields = {
  signIn: {
    username: { label: 'Email', placeholder: 'you@example.com' },
    password: { label: 'Password', placeholder: 'Your password' },
  },
  signUp: {
    email: { label: 'Email', placeholder: 'you@example.com', order: 1 },
    password: { label: 'Password', placeholder: 'At least 8 characters', order: 2 },
    confirm_password: { label: 'Confirm password', placeholder: 'Type it again', order: 3 },
  },
  forgotPassword: {
    username: { label: 'Email', placeholder: 'you@example.com' },
  },
};

function FormHeader({ invited }: { invited: boolean }) {
  return (
    <div className="auth-form-head">
      {invited ? (
        <div className="invite-banner">
          <strong>You've been invited to a family on Tandem.</strong>
          <span>Create an account (or sign in) and you'll join it automatically.</span>
        </div>
      ) : (
        <>
          <h2>Welcome to Tandem</h2>
          <p>Sign in, or create a free account to start a family list.</p>
        </>
      )}
    </div>
  );
}

function FormFooter() {
  return (
    <div className="auth-form-foot">
      <Lock size={13} /> Your lists are private to your family. <a href="/docs">How Tandem works</a>
      <span aria-hidden>·</span>
      <a href="/privacy">Privacy</a>
    </div>
  );
}

export function AuthPage({ invited }: { invited: boolean }) {
  const latest = latestChange();
  return (
    <div className="auth-page">
      <section className="auth-brand">
        <div className="auth-logo">
          <BrandMark size={32} />
          Tandem
        </div>
        <h1>The shared to-do list for your household.</h1>
        <ul className="auth-features">
          {FEATURES.map(({ icon: Icon, text }) => (
            <li key={text}>
              <Icon size={17} />
              <span>{text}</span>
            </li>
          ))}
        </ul>
        <div className="auth-links">
          <a href="/docs">Read the guide</a>
          {latest && (
            <a href="/docs#changelog">
              What's new <span className="auth-date">{latest}</span>
            </a>
          )}
        </div>
      </section>

      <section className="auth-form">
        <Authenticator
          initialState={invited ? 'signUp' : 'signIn'}
          loginMechanisms={['email']}
          signUpAttributes={['email']}
          socialProviders={['google']}
          formFields={formFields}
          components={{
            Header: () => <FormHeader invited={invited} />,
            Footer: FormFooter,
          }}
        />
      </section>
    </div>
  );
}
