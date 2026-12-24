import React, { useState } from 'react';
import axios from 'axios';
import { useAuth } from '../contexts/AuthContext';
import AppLayout from '../components/AppLayout';
import { UserCircle, Lock, CheckCircle2, AlertCircle, Upload } from 'lucide-react';

const API_URL = process.env.REACT_APP_BACKEND_URL;

const resolveAvatarSrc = (pic, name) => {
  if (!pic) return `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(name || 'user')}`;
  if (pic.startsWith('/uploads/')) return `${API_URL}${pic}`;
  return pic;
};

export default function Profile() {
  const { user, updateUser } = useAuth();
  const [name, setName] = useState(user?.name || '');
  const [picture, setPicture] = useState(user?.picture || '');
  const [bio, setBio] = useState(user?.bio || '');
  const [institution, setInstitution] = useState(user?.institution || '');
  const [subjectSpecialty, setSubjectSpecialty] = useState(user?.subject_specialty || '');
  const [emailNotifications, setEmailNotifications] = useState(user?.preferences?.email_notifications ?? true);
  const [studyReminders, setStudyReminders] = useState(user?.preferences?.study_reminders ?? true);

  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState(null);
  const [avatarFile, setAvatarFile] = useState(null);
  const [avatarPreview, setAvatarPreview] = useState('');
  const [uploadingAvatar, setUploadingAvatar] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState(null);

  const handleAvatarSelect = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) {
      setProfileMsg({ type: 'error', text: 'Only JPG, PNG, WebP, or GIF images are allowed.' });
      return;
    }
    if (file.size > 5 * 1024 * 1024) {
      setProfileMsg({ type: 'error', text: 'Image must be 5MB or smaller.' });
      return;
    }
    setAvatarFile(file);
    setAvatarPreview(URL.createObjectURL(file));
    setProfileMsg(null);
  };

  const handleAvatarUpload = async () => {
    if (!avatarFile) return;
    setUploadingAvatar(true);
    setProfileMsg(null);
    try {
      const fd = new FormData();
      fd.append('avatar', avatarFile);
      const res = await axios.post(`${API_URL}/api/users/profile/avatar`, fd, {
        withCredentials: true
      });
      setPicture(res.data.picture);
      updateUser(res.data);
      setAvatarFile(null);
      setAvatarPreview('');
      setProfileMsg({ type: 'success', text: 'Profile picture uploaded and saved.' });
    } catch (err) {
      setProfileMsg({ type: 'error', text: err.response?.data?.error || 'Failed to upload profile picture.' });
    } finally {
      setUploadingAvatar(false);
    }
  };

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setSavingProfile(true);
    setProfileMsg(null);
    try {
      const res = await axios.patch(
        `${API_URL}/api/users/profile`,
        {
          name,
          picture,
          bio,
          institution,
          subject_specialty: subjectSpecialty,
          preferences: {
            email_notifications: emailNotifications,
            study_reminders: studyReminders
          }
        },
        { withCredentials: true }
      );
      updateUser(res.data);
      setProfileMsg({ type: 'success', text: 'Profile updated successfully.' });
    } catch (err) {
      setProfileMsg({ type: 'error', text: err.response?.data?.error || 'Failed to update profile.' });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    setPasswordMsg(null);
    if (newPassword !== confirmPassword) {
      setPasswordMsg({ type: 'error', text: 'New passwords do not match.' });
      return;
    }
    setSavingPassword(true);
    try {
      await axios.post(
        `${API_URL}/api/users/change-password`,
        { current_password: currentPassword, new_password: newPassword },
        { withCredentials: true }
      );
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordMsg({ type: 'success', text: 'Password updated successfully.' });
    } catch (err) {
      setPasswordMsg({ type: 'error', text: err.response?.data?.error || 'Failed to update password.' });
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <AppLayout title="Profile & Account" subtitle="Manage your personal information, preferences, and security">
      <div className="max-w-4xl space-y-8">
        {/* Account Overview & Avatar Upload */}
        <div className="eh-panel p-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-5">
          <div className="flex items-center gap-5">
            <img
              src={avatarPreview || resolveAvatarSrc(picture, name)}
              alt={name}
              className="w-16 h-16 rounded-full object-cover border border-border bg-muted shrink-0"
            />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <h2 className="font-heading font-bold text-xl">{user?.name}</h2>
                <span className="eh-badge-cobalt">{user?.role}</span>
                {user?.role === 'STUDENT' && (
                  <span className="eh-badge-emerald">{user?.points || 0} pts · {user?.tier || 'BRONZE'}</span>
                )}
              </div>
              <p className="text-sm text-muted-foreground mt-1">{user?.email}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label className="eh-btn-outline px-3.5 py-2 text-xs cursor-pointer">
              <Upload size={14} />
              <span>Choose Photo</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={handleAvatarSelect}
                className="hidden"
              />
            </label>
            {avatarFile && (
              <button
                type="button"
                onClick={handleAvatarUpload}
                disabled={uploadingAvatar}
                className="eh-btn-primary px-3.5 py-2 text-xs"
              >
                {uploadingAvatar ? 'Uploading...' : 'Save Photo'}
              </button>
            )}
          </div>
        </div>

        {/* Profile Form */}
        <form onSubmit={handleSaveProfile} className="eh-panel p-6 space-y-5">
          <div className="flex items-center gap-2.5 border-b border-border pb-4">
            <UserCircle size={18} className="text-primary" />
            <h3 className="eh-section-title">Personal Details</h3>
          </div>

          {profileMsg && (
            <div className={`p-3 rounded-xl text-sm flex items-center gap-2 ${
              profileMsg.type === 'success'
                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20'
                : 'bg-destructive/10 text-destructive border border-destructive/20'
            }`}>
              {profileMsg.type === 'success' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
              <span>{profileMsg.text}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                Full Name
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="eh-input"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                Avatar Image URL
              </label>
              <input
                type="url"
                value={picture}
                onChange={(e) => setPicture(e.target.value)}
                placeholder="https://..."
                className="eh-input"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                Institution / Organization
              </label>
              <input
                type="text"
                value={institution}
                onChange={(e) => setInstitution(e.target.value)}
                placeholder="University or School"
                className="eh-input"
              />
            </div>
            {(user?.role === 'TEACHER' || user?.role === 'ADMIN') && (
              <div>
                <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                  Subject Specialty
                </label>
                <input
                  type="text"
                  value={subjectSpecialty}
                  onChange={(e) => setSubjectSpecialty(e.target.value)}
                  placeholder="e.g. Data Structures & Algorithms"
                  className="eh-input"
                />
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
              Bio
            </label>
            <textarea
              rows={3}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Tell classmates or students a bit about yourself..."
              className="eh-input"
            />
          </div>

          <div className="pt-2 space-y-2.5">
            <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Preferences</p>
            <label className="flex items-center gap-2.5 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={emailNotifications}
                onChange={(e) => setEmailNotifications(e.target.checked)}
                className="rounded border-border"
              />
              <span>Receive course and session notifications</span>
            </label>
            <label className="flex items-center gap-2.5 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={studyReminders}
                onChange={(e) => setStudyReminders(e.target.checked)}
                className="rounded border-border"
              />
              <span>Enable daily study streak reminders</span>
            </label>
          </div>

          <div className="pt-2">
            <button type="submit" disabled={savingProfile} className="eh-btn-primary px-5 py-2.5">
              {savingProfile ? 'Saving...' : 'Save profile'}
            </button>
          </div>
        </form>

        {/* Change Password */}
        <form onSubmit={handleChangePassword} className="eh-panel p-6 space-y-5">
          <div className="flex items-center gap-2.5 border-b border-border pb-4">
            <Lock size={18} className="text-primary" />
            <h3 className="eh-section-title">Change Password</h3>
          </div>

          {passwordMsg && (
            <div className={`p-3 rounded-xl text-sm flex items-center gap-2 ${
              passwordMsg.type === 'success'
                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border border-emerald-500/20'
                : 'bg-destructive/10 text-destructive border border-destructive/20'
            }`}>
              {passwordMsg.type === 'success' ? <CheckCircle2 size={16} /> : <AlertCircle size={16} />}
              <span>{passwordMsg.text}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                Current Password
              </label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="eh-input"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                New Password
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="eh-input"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                Confirm New Password
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="eh-input"
              />
            </div>
          </div>

          <button type="submit" disabled={savingPassword} className="eh-btn-outline px-5 py-2.5">
            {savingPassword ? 'Updating...' : 'Update password'}
          </button>
        </form>
      </div>
    </AppLayout>
  );
}

