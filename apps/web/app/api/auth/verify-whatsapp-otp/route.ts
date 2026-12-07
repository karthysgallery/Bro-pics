import { NextResponse } from 'next/server';
import { checkRateLimit } from '../../../../lib/rate-limit';
import { withAuthErrors } from '../../../../lib/services/auth-route';
import { getWhatsAppOtpProvider } from '../../../../lib/services/whatsapp/provider-factory';
import {
  normalizeIndianPhoneNumber,
  maskPhoneNumber,
} from '../../../../lib/services/whatsapp/otp-store';
import { UserStore } from '../../../../lib/services/user-store';
import {
  validatePasswordRequirements,
  hashPassword,
} from '../../../../lib/services/password';
import { createSessionToken, attachSessionCookie } from '../../../../lib/services/session';
import { logAuthEvent } from '../../../../lib/services/auth-audit';
import { billingDb } from '../../../../lib/billing/server';
import { recordSignInNotice } from '@bro-pics/shared/src/whatsapp/consent';

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

async function handlePost(request: Request): Promise<NextResponse> {
  const rateLimit = checkRateLimit(request, 'write');
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: 'Too many attempts. Please try again shortly.' },
      { status: 429, headers: { 'Retry-After': String(rateLimit.retryAfterSeconds) } }
    );
  }

  let body: {
    phone?: string;
    otp?: string;
    purpose?: 'login' | 'register' | 'quick';
    fullName?: string;
    email?: string | null;
    password?: string;
    /** The page showed the WhatsApp notice (order updates and cart reminders) beside the button. */
    waNotice?: boolean;
  };

  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  const { phone, otp, purpose = 'login', fullName, email, password } = body;

  if (!phone || typeof phone !== 'string') {
    return NextResponse.json({ error: 'Please enter a valid WhatsApp mobile number.' }, { status: 400 });
  }

  if (!otp || typeof otp !== 'string' || otp.trim().length !== 6) {
    return NextResponse.json({ error: 'Please enter the 6-digit WhatsApp verification code.' }, { status: 400 });
  }

  let normalizedPhone: string;
  try {
    normalizedPhone = normalizeIndianPhoneNumber(phone);
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || 'Please enter a valid 10-digit Indian mobile number.' },
      { status: 400 }
    );
  }

  const maskedPhone = maskPhoneNumber(normalizedPhone);

  // 1. Verify OTP with centralized WhatsApp OTP provider
  const provider = getWhatsAppOtpProvider();
  const verifyResult = await provider.verifyOtp(normalizedPhone, otp.trim());

  if (!verifyResult.success) {
    const errorEvent =
      verifyResult.code === 'EXPIRED_OTP'
        ? 'otp_expired'
        : 'otp_failed';

    await logAuthEvent({
      event: errorEvent,
      phoneNumberMasked: maskedPhone,
      request,
      details: { purpose, code: verifyResult.code, providerMode: provider.mode },
    });

    const statusCode = verifyResult.code === 'TOO_MANY_ATTEMPTS' ? 429 : 400;
    return NextResponse.json({ error: verifyResult.error, code: verifyResult.code }, { status: statusCode });
  }

  // The number is now proven to be the customer's own, on a page that told them about order updates and cart
  // reminders on WhatsApp: that is their permission for cart reminders (never offers; never undoes a STOP). Never
  // blocks signing in.
  if (body.waNotice === true && (purpose === 'quick' || purpose === 'register')) {
    try {
      await recordSignInNotice(billingDb(), { phone: normalizedPhone, nowIso: new Date().toISOString() });
    } catch (err) {
      console.error('[verify-otp] could not record the WhatsApp notice permission', String(err).slice(0, 200));
    }
  }

  // Quick mode: a number with no account yet gets one now, with nothing else asked (the name and address are taken
  // at checkout). A number that has an account simply signs in (the login flow below).
  const quickNew = purpose === 'quick' && !(await UserStore.findByPhone(normalizedPhone));

  // 2. Registration Flow
  if (purpose === 'register' || quickNew) {
    // Validate required registration fields
    if (!quickNew && (!fullName || typeof fullName !== 'string' || fullName.trim().length < 2)) {
      return NextResponse.json(
        { error: 'Please provide your full name (minimum 2 characters).' },
        { status: 400 }
      );
    }

    // Email is OPTIONAL. Validate only when provided
    if (email && typeof email === 'string' && email.trim() !== '') {
      if (!isValidEmail(email)) {
        return NextResponse.json(
          { error: 'Please enter a valid email address.' },
          { status: 400 }
        );
      }
    }

    // Password is REQUIRED for a full sign-up (not for a quick one)
    if (!quickNew && (!password || typeof password !== 'string')) {
      return NextResponse.json(
        { error: 'Password is required to create your account.' },
        { status: 400 }
      );
    }

    const passwordValidation = quickNew ? { valid: true, errors: [] as string[] } : validatePasswordRequirements(password!);
    if (!passwordValidation.valid) {
      return NextResponse.json(
        { error: passwordValidation.errors.join(' ') },
        { status: 400 }
      );
    }

    // Hash password securely (scrypt)
    const passwordHash = quickNew ? null : hashPassword(password!);

    let customerResult;
    try {
      customerResult = await UserStore.createCustomer({
        phone: normalizedPhone,
        fullName: quickNew ? '' : fullName!,
        // Self-service sign-up never takes over an existing sign-in record (it could be a staff account).
        reuseExistingAuth: false,
        email: !quickNew && email && email.trim() ? email.trim() : null,
        passwordHash,
      });
    } catch (createErr: any) {
      return NextResponse.json(
        { error: createErr?.message || 'Failed to create account. Please try again.' },
        { status: 409 }
      );
    }

    const { user, customToken } = customerResult;

    // Log security events
    await logAuthEvent({
      event: 'otp_verified',
      phoneNumberMasked: maskedPhone,
      userId: user.id,
      request,
      details: { purpose: 'register' },
    });

    await logAuthEvent({
      event: 'account_created',
      phoneNumberMasked: maskedPhone,
      userId: user.id,
      request,
      details: { hasEmail: Boolean(user.email) },
    });

    await logAuthEvent({
      event: 'login_success',
      phoneNumberMasked: maskedPhone,
      userId: user.id,
      request,
      details: { method: 'whatsapp_otp_register' },
    });

    // Create session token & Set-Cookie
    const sessionToken = createSessionToken({
      userId: user.id,
      phone: user.phone,
      role: user.role,
      name: user.displayName,
      email: user.email,
      status: user.status,
    });

    const response = NextResponse.json(
      {
        success: true,
        user: {
          id: user.id,
          phone: user.phone,
          displayName: user.displayName,
          firstName: user.firstName,
          lastName: user.lastName,
          email: user.email,
          role: user.role,
          whatsappVerified: user.whatsappVerified,
        },
        customToken,
      },
      { status: 200 }
    );

    attachSessionCookie(response, sessionToken);
    return response;
  }

  // 3. Login Flow
  const existingUser = await UserStore.findByPhone(normalizedPhone);
  if (!existingUser) {
    await logAuthEvent({
      event: 'login_failed',
      phoneNumberMasked: maskedPhone,
      request,
      details: { reason: 'account_not_found' },
    });
    return NextResponse.json(
      { error: 'No account found with this WhatsApp number.', notRegistered: true },
      { status: 404 }
    );
  }

  if (existingUser.status === 'disabled') {
    return NextResponse.json(
      { error: 'This account has been disabled. Please contact customer support.' },
      { status: 403 }
    );
  }

  // In mock mode the code is handed to whoever asks for it, so OTP proves
  // nothing about phone ownership. Privileged accounts (admin/staff/…, by
  // users-doc role OR Auth custom claim) must therefore never be reachable
  // through OTP-only sign-in until a real delivery provider is configured.
  if (provider.mode === 'mock') {
    const effectiveRole = await UserStore.getEffectiveRole(existingUser);
    if (effectiveRole !== 'customer') {
      await logAuthEvent({
        event: 'login_failed',
        phoneNumberMasked: maskedPhone,
        userId: existingUser.id,
        request,
        details: { reason: 'privileged_account_requires_password', method: 'whatsapp_otp_login' },
      });
      return NextResponse.json(
        { error: 'Staff and admin accounts must sign in with a password.', code: 'PASSWORD_REQUIRED' },
        { status: 403 }
      );
    }
  }

  // Record login & get custom token
  const customToken = await UserStore.recordLogin(existingUser.id);

  await logAuthEvent({
    event: 'otp_verified',
    phoneNumberMasked: maskedPhone,
    userId: existingUser.id,
    request,
    details: { purpose: 'login' },
  });

  await logAuthEvent({
    event: 'login_success',
    phoneNumberMasked: maskedPhone,
    userId: existingUser.id,
    request,
    details: { method: 'whatsapp_otp_login' },
  });

  // Create session token & Set-Cookie
  const sessionToken = createSessionToken({
    userId: existingUser.id,
    phone: existingUser.phone,
    role: existingUser.role,
    name: existingUser.displayName,
    email: existingUser.email,
    status: existingUser.status,
  });

  const response = NextResponse.json(
    {
      success: true,
      user: {
        id: existingUser.id,
        phone: existingUser.phone,
        displayName: existingUser.displayName,
        firstName: existingUser.firstName,
        lastName: existingUser.lastName,
        email: existingUser.email,
        role: existingUser.role,
        whatsappVerified: true,
      },
      customToken,
    },
    { status: 200 }
  );

  attachSessionCookie(response, sessionToken);
  return response;
}

export const POST = withAuthErrors(handlePost);
