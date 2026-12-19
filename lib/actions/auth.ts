'use server'

import { redirect } from 'next/navigation'
import { cookies } from 'next/headers'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient, findAuthUserByEmail } from '@/lib/supabase/admin'
import { generateDeviceFingerprint, checkRateLimit } from '@/lib/utils/security'
import { isDisposableEmail } from '@/lib/utils/email'
import { logUserAction } from '@/lib/actions/activity-log'
import type { ActionState } from '@/types/app.types'
import crypto from 'crypto'

import { queueEmail } from '@/lib/email/queue'
import { buildWelcomeEmail, buildPasswordChangedEmail, buildOtpEmail, buildForgotPasswordEmail } from '@/lib/email/templates'


// ── Google OAuth ─────────────────────────────────────────────────────────────

export async function signInWithGoogle(
  redirectTo?: string,
  role?: 'buyer' | 'shopper'
): Promise<{ url: string } | { error: string }> {
  const supabase = await createClient()

  const siteUrl =
    process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'

  // Safe path only — guard against open redirects
  const safePath =
    redirectTo && redirectTo.startsWith('/') && !redirectTo.startsWith('//')
      ? redirectTo
      : '/dashboard'

  // If a signup role is specified, persist in a secure short-lived cookie as fallback
  if (role) {
    try {
      const cookieStore = await cookies()
      cookieStore.set('kelal_signup_role', role, {
        maxAge: 600, // 10 minutes
        path: '/',
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
      })
    } catch (err) {
      console.warn('[signInWithGoogle] Could not set role cookie:', err)
    }
  }

  const queryParams = new URLSearchParams()
  queryParams.set('next', safePath)
  if (role) {
    queryParams.set('role', role)
  }

  const callbackUrl = `${siteUrl}/auth/callback?${queryParams.toString()}`

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: {
      redirectTo: callbackUrl,
      queryParams: {
        access_type: 'offline',
        prompt: 'consent',
      },
    },
  })

  if (error || !data.url) {
    return { error: 'Failed to start Google sign-in. Please try again.' }
  }

  return { url: data.url }
}

// ── Email sign-up ─────────────────────────────────────────────────────────────

export async function signUp(
  _prevState: ActionState,
  formData: FormData
): Promise<ActionState> {
  const email    = (formData.get('email')            as string)?.trim().toLowerCase()
  const password = (formData.get('password')         as string) ?? ''
  const confirmPassword = (formData.get('confirm_password') as string) ?? ''
  const fullName = (formData.get('full_name')        as string)?.trim()
  const phone    = (formData.get('phone')            as string)?.trim()
  const role     = (formData.get('role')             as string)?.trim()

  // ── Field presence ──────────────────────────────────────────────────
  if (!email || !password || !fullName || !phone || !role) {
    return { error: 'All fields are required, including phone number.' }
  }

  // ── Name must not contain digits ────────────────────────────────────
  if (/\d/.test(fullName)) {
    return { error: 'Full name must not contain numbers.' }
  }

  // ── Disposable Email Check ──────────────────────────────────────────
  if (isDisposableEmail(email)) {
    return { error: 'Disposable email addresses are not allowed.' }
  }

  // ── Rate Limiting ────────────────────────────────────────────────────
  const { ip } = await generateDeviceFingerprint()
  const isLocalhost = ip === '127.0.0.1' || ip === '::1' || ip === 'localhost'
  const isAllowed = isLocalhost ? true : await checkRateLimit(`signup:${ip}`, 5, 3600) // 5 signups per hour
  if (!isAllowed) {
    return { error: 'Too many registration attempts. Please try again later.' }
  }

  // ── Password rules ───────────────────────────────────────────────────
  if (password.length < 8) {
    return { error: 'Password must be at least 8 characters.' }
  }
  if (password !== confirmPassword) {
    return { error: 'Passwords do not match.' }
  }
  
  // Strength validation (must have at least 2 categories of complexity)
  let score = 0
  if (password.length >= 8) score++
  if (password.length >= 12) score++
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score++
  if (/[0-9]/.test(password)) score++
  if (/[^A-Za-z0-9]/.test(password)) score++
  if (score < 2) {
    return { error: 'Password is too weak. Please add uppercase letters, numbers, or symbols.' }
  }

  // ── Role guard ───────────────────────────────────────────────────────
  if (!['buyer', 'shopper'].includes(role)) {
    return { error: 'Invalid role selected.' }
  }

  // Create user in unconfirmed state using the admin client (prevents auto-sending email links)
  const adminClient = createAdminClient()
  const { data, error } = await adminClient.auth.admin.createUser({
    email,
    password,
    email_confirm: false,
    user_metadata: { full_name: fullName, phone, role }
  })

  if (error) {
    return { error: error.message }
  }

  if (data.user && email) {
    const otp = Math.floor(100000 + Math.random() * 900000).toString()
    const otpHash = crypto.createHash('sha256').update(otp).digest('hex')
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString() // 10 mins

    const { error: otpError } = await adminClient.from('email_verifications').upsert({
      email,
      otp_hash: otpHash,
      attempts: 0,
      expires_at: expiresAt,
      created_at: new Date().toISOString()
    }, { onConflict: 'email' })

    if (otpError) {
      console.error('[Signup] Failed to store OTP:', otpError)
      return { error: 'Failed to initialize verification. Please try again.' }
    }

    const otpEmail = buildOtpEmail(otp, 'email-verification', 10)
    await queueEmail('email-verification-otp', {
      to: email,
      subject: otpEmail.subject,
      html: otpEmail.html,
      text: otpEmail.text
    }, `email-verification-${email}-${Date.now()}`).catch(err => {
      console.error('[Signup verification email] Failed to queue email:', err)
    })
  }

  return { success: 'confirm-otp', email }
}

// ── Email sign-in ─────────────────────────────────────────────────────────────

export async function signIn(
  _prevState: ActionState,
  formData: FormData
): Promise<ActionState> {
  const supabase = await createClient()

  const email = formData.get('email') as string
  const password = formData.get('password') as string

  if (!email || !password) {
    return { error: 'Email and password are required.' }
  }

  // ── Rate Limiting ────────────────────────────────────────────────────
  const { fingerprint, ip, userAgent } = await generateDeviceFingerprint()
  
  // Limit by IP (10 per 15 minutes)
  const isIpAllowed = await checkRateLimit(`login_ip:${ip}`, 10, 900)
  if (!isIpAllowed) {
    return { error: 'Too many attempts from this network. Try again later.' }
  }

  // Limit by Email (5 per 15 minutes)
  const isEmailAllowed = await checkRateLimit(`login_email:${email}`, 5, 900)
  if (!isEmailAllowed) {
    return { error: 'Too many failed attempts for this account. Try again later.' }
  }

  const { data, error } = await supabase.auth.signInWithPassword({ email, password })

  if (error) {
    // Log failed attempt
    await supabase.rpc('log_login_attempt', {
      p_email: email,
      p_ip_address: ip,
      p_device_fingerprint: fingerprint,
      p_is_success: false,
    })
    return { error: 'Invalid email or password.' }
  }

  // ── Role guard — admins must use the admin portal ─────────────────
  const { data: profile } = await supabase
    .from('profiles')
    .select('role, full_name')
    .eq('id', data.user.id)
    .single()

  if (profile?.role === 'admin' || profile?.role === 'staff') {
    await supabase.auth.signOut()
    return {
      error: 'Admin and staff accounts cannot sign in here. Please use the Admin Portal.',
    }
  }

  // ── Login tracking & Device Fingerprinting ────────────────────────────
  // Log successful attempt
  await supabase.rpc('log_login_attempt', {
    p_email: email,
    p_ip_address: ip,
    p_device_fingerprint: fingerprint,
    p_is_success: true,
  })

  // Add to activity logs for all users
  await logUserAction({
    userId: data.user.id,
    userName: profile?.full_name ?? email,
    actionType: 'login',
    description: `User logged in via email (${profile?.role ?? 'buyer'})`
  })

  // Check if device is recognized
  const { data: deviceRecord } = await supabase
    .from('user_devices')
    .select('*')
    .eq('user_id', data.user.id)
    .eq('device_fingerprint', fingerprint)
    .single()

  if (!deviceRecord) {
    // Check if user has any existing verified devices
    const { count: verifiedCount } = await supabase
      .from('user_devices')
      .select('*', { count: 'exact', head: true })
      .eq('user_id', data.user.id)
      .eq('is_verified', true)

    const isFirstDevice = (verifiedCount ?? 0) === 0

    if (isFirstDevice) {
      // First device is auto-verified
      await supabase.from('user_devices').insert({
        user_id: data.user.id,
        device_fingerprint: fingerprint,
        ip_address: ip,
        user_agent: userAgent,
        is_verified: true,
        last_login_at: new Date().toISOString()
      })
    } else {
      // New device detected for existing user — require verification
      const otp = Math.floor(100000 + Math.random() * 900000).toString()
      const otpExpiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString() // 10 minutes

      const { error: insertError } = await supabase.from('user_devices').insert({
        user_id: data.user.id,
        device_fingerprint: fingerprint,
        ip_address: ip,
        user_agent: userAgent,
        is_verified: false,
        otp_code: otp,
        otp_expires_at: otpExpiresAt,
        otp_attempts: 0,
        otp_sent_at: new Date().toISOString(),
        last_login_at: new Date().toISOString()
      })

      if (!insertError) {
        await supabase
          .from('profiles')
          .update({ requires_verification: true })
          .eq('id', data.user.id)

        // Queue the OTP email
        const otpEmail = buildOtpEmail(otp, 'device-verification', 10)
        await queueEmail(
          'otp-device-verification',
          {
            to: email,
            subject: otpEmail.subject,
            html: otpEmail.html,
            text: otpEmail.text,
          },
          `otp-device-${data.user.id}-${Date.now()}`
        ).catch(console.error)
      }
    }
  } else {
    // Update last login
    await supabase
      .from('user_devices')
      .update({ last_login_at: new Date().toISOString() })
      .eq('id', deviceRecord.id)
  }

  return { success: 'true' }
}

// ── Sign-out ──────────────────────────────────────────────────────────────────

export async function signOut() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (user) {
    const { data: profile } = await supabase.from('profiles').select('full_name').eq('id', user.id).single()
    await logUserAction({
      userId: user.id,
      userName: profile?.full_name ?? user.email ?? 'Unknown',
      actionType: 'logout',
      description: 'User logged out manually'
    })
  }
  await supabase.auth.signOut()

  // Ensure all auth cookies and chunks are expired/cleared
  const cookieStore = await cookies()
  const allCookies = cookieStore.getAll()
  for (const c of allCookies) {
    if (c.name.startsWith('sb-') && c.name.includes('-auth-token')) {
      cookieStore.delete(c.name)
    }
  }

  redirect('/')
}

// ── Password reset ────────────────────────────────────────────────────────────

export async function resetPassword(
  _prevState: ActionState,
  formData: FormData
): Promise<ActionState> {
  const adminClient = createAdminClient()
  const email = (formData.get('email') as string)?.trim().toLowerCase()

  if (!email) {
    return { error: 'Email is required.' }
  }

  // ── Rate Limiting ────────────────────────────────────────────────────
  const { ip } = await generateDeviceFingerprint()
  const isAllowed = await checkRateLimit(`reset:${ip}`, 100, 3600) // 100 resets per hour
  if (!isAllowed) {
    return { error: 'Too many reset requests. Please try again later.' }
  }

  // Check if user exists across all auth pages
  const { user, error: userError } = await findAuthUserByEmail(adminClient, email)
  if (userError) {
    console.error('[Reset Password] Error looking up user:', userError)
    return { error: 'Unable to look up account right now. Please try again later.' }
  }
  
  if (!user) {
    // Return success anyway to prevent email enumeration
    return { success: 'Check your inbox — we sent you a verification code.', email }
  }

  // Generate 6-digit OTP
  const otp = Math.floor(100000 + Math.random() * 900000).toString()
  const otpHash = crypto.createHash('sha256').update(otp).digest('hex')
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString() // 10 mins

  // Store in email_verifications
  const { error: otpError } = await adminClient.from('email_verifications').upsert({
    email,
    otp_hash: otpHash,
    attempts: 0,
    expires_at: expiresAt,
    created_at: new Date().toISOString()
  }, { onConflict: 'email' })

  if (otpError) {
    console.error('[Reset Password] Failed to store OTP:', otpError)
    return { error: 'Failed to generate reset code. Please try again later.' }
  }

  // Send email
  const emailData = buildForgotPasswordEmail(otp)
  const emailResult = await queueEmail('password-reset', {
    to: email,
    subject: emailData.subject,
    html: emailData.html,
    text: emailData.text
  }, `password-reset-${email}-${Date.now()}`)

  if (!emailResult.sent) {
    console.error('[Reset Password] Failed to send reset email:', emailResult.error)
    return { error: 'Failed to send reset email. Please try again in a moment.' }
  }

  return { success: 'Check your inbox — we sent you a verification code.', email }
}

export async function verifyPasswordResetOtp(email: string, otpCode: string): Promise<ActionState> {
  const adminClient = createAdminClient()
  const normalizedEmail = email?.trim().toLowerCase()

  if (!normalizedEmail || !otpCode || otpCode.trim().length !== 6) {
    return { error: 'Invalid verification details.' }
  }

  // 1. Fetch OTP record
  const { data: record, error: fetchError } = await adminClient
    .from('email_verifications')
    .select('*')
    .eq('email', normalizedEmail)
    .maybeSingle()

  if (fetchError || !record) {
    return { error: 'Verification code not found or expired. Please request a new one.' }
  }

  // 2. Check attempts
  if (record.attempts >= 5) {
    return { error: 'Maximum verification attempts exceeded. Please request a new code.' }
  }

  // 3. Check expiry
  if (new Date() > new Date(record.expires_at)) {
    return { error: 'Verification code has expired. Please request a new one.' }
  }

  // 4. Verify code (SHA-256 hashed comparison)
  const inputHash = crypto.createHash('sha256').update(otpCode.trim()).digest('hex')
  if (record.otp_hash !== inputHash) {
    const newAttempts = record.attempts + 1
    
    await adminClient
      .from('email_verifications')
      .update({ attempts: newAttempts })
      .eq('email', normalizedEmail)

    if (newAttempts >= 5) {
      return { error: 'Maximum attempts reached. Please request a new code.' }
    }

    return { error: `Incorrect code. ${5 - newAttempts} attempt(s) remaining.` }
  }

  // Success! Don't delete the record yet, we need it to verify the actual password change
  return { success: 'true' }
}

export async function confirmPasswordWithOtp(
  _prevState: ActionState,
  formData: FormData
): Promise<ActionState> {
  const adminClient = createAdminClient()
  
  const email = (formData.get('email') as string)?.trim().toLowerCase()
  const otpCode = formData.get('otp') as string
  const password = formData.get('password') as string
  const confirmPassword = formData.get('confirm_password') as string

  if (!email || !otpCode || !password || !confirmPassword) {
    return { error: 'All fields are required.' }
  }

  if (password.length < 8) {
    return { error: 'Password must be at least 8 characters.' }
  }
  if (password !== confirmPassword) {
    return { error: 'Passwords do not match.' }
  }

  // Verify the OTP one last time
  const { data: record, error: fetchError } = await adminClient
    .from('email_verifications')
    .select('*')
    .eq('email', email)
    .maybeSingle()

  if (fetchError || !record) {
    return { error: 'Verification session expired. Please request a new code.' }
  }

  if (new Date() > new Date(record.expires_at)) {
    return { error: 'Verification code has expired. Please request a new one.' }
  }

  const inputHash = crypto.createHash('sha256').update(otpCode.trim()).digest('hex')
  if (record.otp_hash !== inputHash) {
    return { error: 'Invalid verification code.' }
  }

  // OTP is valid. Now find the user across all pages and update their password
  const { user, error: userError } = await findAuthUserByEmail(adminClient, email)

  if (!user || userError) {
    return { error: 'User account not found.' }
  }

  const { error: updateError } = await adminClient.auth.admin.updateUserById(user.id, {
    password
  })

  if (updateError) {
    return { error: 'Failed to update password. Please try again.' }
  }

  // Delete the OTP record to prevent reuse
  await adminClient.from('email_verifications').delete().eq('email', email)

  // Notify user that password was changed
  await notifyPasswordChangedForUser(user.id, user.email || email, user.user_metadata?.full_name)

  return { success: 'Password successfully updated.' }
}

async function notifyPasswordChangedForUser(userId: string, email: string, fullName: string | undefined) {
  const name = fullName || email.split('@')[0] || 'User'
  const emailData = buildPasswordChangedEmail(name)

  await queueEmail('security-password-changed', {
    to: email,
    subject: emailData.subject,
    html: emailData.html,
    text: emailData.text
  }, `password-changed-${userId}-${Date.now()}`)
}


export async function notifyPasswordChanged() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user || !user.email) return { error: 'Not authenticated' }

  const { data: profile } = await supabase
    .from('profiles')
    .select('full_name')
    .eq('id', user.id)
    .single()

  const fullName = profile?.full_name || user.email.split('@')[0] || 'User'
  const emailData = buildPasswordChangedEmail(fullName)

  await queueEmail('security-password-changed', {
    to: user.email,
    subject: emailData.subject,
    html: emailData.html,
    text: emailData.text
  }, `password-changed-${user.id}-${Date.now()}`)

  return { success: true }
}
