import React from 'react';
import axios from 'axios';
import { toast } from 'sonner';
import { areCookiesBlocked } from '../lib/authToken';

const API_URL = process.env.REACT_APP_BACKEND_URL;

/** Opens a lesson or note file in a new tab. Children and other props go to the link. */
export default function FileLink({ url, children, ...props }) {
  const isOurs = url.startsWith('/uploads/');
  const href = isOurs ? `${API_URL}${url}` : url;

  const open = async (e) => {
    // The cookie opens the file by itself. Where cookies are blocked, ask for a
    // link that carries its own permission.
    if (!isOurs || !areCookiesBlocked()) return;
    e.preventDefault();
    const tab = window.open('', '_blank'); // now, while the click still counts for the pop-up blocker
    if (tab) tab.opener = null;
    try {
      const res = await axios.post(`${API_URL}/api/files/link`, { path: url }, { withCredentials: true });
      if (tab) tab.location.replace(`${API_URL}${res.data.url}`);
      else window.location.assign(`${API_URL}${res.data.url}`);
    } catch (err) {
      tab?.close();
      toast.error(err.response?.data?.error || 'The file could not be opened');
    }
  };

  return <a href={href} target="_blank" rel="noopener noreferrer" onClick={open} {...props}>{children}</a>;
}
