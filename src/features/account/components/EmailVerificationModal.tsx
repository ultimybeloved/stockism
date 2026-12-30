import { useState } from 'react';
import { sendEmailVerification, signOut } from 'firebase/auth';
import { auth } from '../../../firebase';
import { themeClasses } from '../../../utils/theme';
import type { User } from 'firebase/auth';
import type { UserData } from '../../../types';
import { useModalFocus } from '../../../shared/hooks/useModalFocus';
import PixelIcon from '../../../shared/components/PixelIcon';

const EmailVerificationModal = ({ user, userData }: { user: User; userData: UserData | null }) => {
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');

  const handleResendVerification = async () => {
    if (!user) return;
    setLoading(true);
    setMessage('');
    try {
      await sendEmailVerification(user);
      setMessage('Verification email sent! Please check your inbox.');
    } catch (err) {
      setMessage('Error sending email. Please try again later.');
    }
    setLoading(false);
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  const handleCheckVerification = () => {
    // Force reload user to check verification status
    if (user) {
      user
        .reload()
        .then(() => {
          if (user.emailVerified) {
            window.location.reload(); // Refresh to update state
          } else {
            setMessage('Email not yet verified. Please check your inbox.');
          }
        })
        .catch(() => setMessage("Couldn't check right now. Please try again in a moment."));
    }
  };

  const { textClass, mutedClass, overlayClass, modalShellClass, ghostBtnClass } = themeClasses;
  const dialogRef = useModalFocus();

  return (
    <div className={`${overlayClass} z-50`}>
      <div ref={dialogRef} className={`${modalShellClass} max-w-md p-6`}>
        <div className="text-center mb-6">
          <h2 className={`text-xl font-semibold mb-2 ${textClass}`}>Verify Your Email</h2>
          <p className={`text-sm ${mutedClass}`}>
            We sent a verification link to <span className={`font-semibold ${textClass}`}>{user?.email}</span>
          </p>
        </div>

        {message && (
          <div
            className={`mb-4 p-3 rounded-sm text-sm ${
              message.includes('sent')
                ? 'light:bg-green-100 light:text-green-800 dark:bg-green-900/30 dark:text-green-400'
                : 'light:bg-red-100 light:text-red-800 dark:bg-red-900/30 dark:text-red-400'
            }`}
          >
            {message}
          </div>
        )}

        <div className="mb-6 p-4 rounded-sm light:bg-slate-100 dark:bg-slate-800">
          <p className={`text-sm ${textClass} mb-2`}>
            <PixelIcon name="missions" className="w-4 h-4 mr-1 align-[-3px]" />
            Next steps:
          </p>
          <ol className={`text-sm ${mutedClass} space-y-1 list-decimal list-inside`}>
            <li>Check your email inbox (and spam folder)</li>
            <li>Click the verification link in the email</li>
            <li>Return here and click "I've Verified"</li>
          </ol>
        </div>

        <div className="space-y-2">
          <button
            onClick={handleCheckVerification}
            className="w-full py-2.5 px-4 rounded-sm bg-orange-600 hover:bg-orange-700 text-white font-semibold"
          >
            I've Verified My Email
          </button>

          <button
            onClick={handleResendVerification}
            disabled={loading}
            className={`w-full py-2.5 px-4 rounded-sm border ${ghostBtnClass} disabled:opacity-50`}
          >
            {loading ? 'Sending...' : 'Resend Verification Email'}
          </button>

          <button
            onClick={handleSignOut}
            className={`w-full py-2 px-4 text-sm ${mutedClass} ${userData?.colorBlindMode ? 'hover:text-purple-500' : 'hover:text-red-500'}`}
          >
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );
};

export default EmailVerificationModal;
