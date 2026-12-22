import { ApiClientError } from '@pet-agent/api-client';
import type { ApprovalView, MemoryView, PetView } from '@pet-agent/protocol';
import { Redirect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, Switch, Text, View } from 'react-native';
import { Body, Button, Card, Field, Title } from '../src/components';
import { api } from '../src/lib/api';
import { useAuth } from '../src/lib/auth';
import { t } from '../src/lib/i18n';
import { useTheme } from '../src/lib/theme';

/** View, add and delete memories (criterion 10); approve the pet's suggestions (criterion 12). */

const SAVE_POLL_MS = 2_000;
const MAX_SAVE_POLLS = 60;
export default function MemoriesScreen() {
  const theme = useTheme();
  const { session, loading } = useAuth();
  const [pet, setPet] = useState<PetView | null | undefined>(undefined);
  const [memories, setMemories] = useState<MemoryView[]>([]);
  const [approvals, setApprovals] = useState<ApprovalView[]>([]);
  const [draft, setDraft] = useState('');
  const [allowSensitive, setAllowSensitive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [initError, setInitError] = useState(false);
  // Approved suggestions are saved by the worker: refresh until their tasks finish.
  const [awaiting, setAwaiting] = useState<string[]>([]);
  const signedIn = session !== null;

  const load = useCallback(async () => {
    if (!api) return;
    // Task state first, memories after: a save seen as finished is then in the list.
    const [p, agent] = await Promise.all([api.getPet(), api.getAgentOverview()]);
    const mem = await api.listMemories();
    setPet(p);
    setMemories(mem);
    setApprovals(agent.approvals.filter((a) => a.state === 'pending'));
    // Only a task seen finished is done; one outside the recent list keeps polling
    // (bounded by MAX_SAVE_POLLS).
    const done = new Set(
      agent.tasks
        .filter((x) => ['completed', 'failed', 'cancelled'].includes(x.state))
        .map((x) => x.id),
    );
    setAwaiting((ids) =>
      ids.some((id) => done.has(id)) ? ids.filter((id) => !done.has(id)) : ids,
    );
  }, []);

  const init = useCallback(() => {
    setInitError(false);
    load().catch(() => setInitError(true));
  }, [load]);

  useEffect(() => {
    if (signedIn) init();
  }, [signedIn, init]);

  useEffect(() => {
    if (awaiting.length === 0) return;
    let polls = 0;
    const timer = setInterval(() => {
      if (++polls > MAX_SAVE_POLLS) {
        setAwaiting([]);
        return;
      }
      load().catch(() => undefined);
    }, SAVE_POLL_MS);
    return () => clearInterval(timer);
  }, [awaiting.length, load]);

  if (loading) return <ActivityIndicator style={{ flex: 1 }} />;
  if (!session || !api) return <Redirect href="/" />;
  const client = api;
  if (pet === undefined) {
    return initError ? (
      <View style={{ flex: 1, padding: 20, gap: 12 }}>
        <Body>{t('errors.generic')}</Body>
        <Button label={t('account.retry')} onPress={init} />
      </View>
    ) : (
      <ActivityIndicator style={{ flex: 1 }} />
    );
  }
  if (pet === null) {
    return (
      <View style={{ flex: 1, padding: 20 }}>
        <Body>{t('chat.noPet')}</Body>
      </View>
    );
  }
  const name = pet.name;
  const petId = pet.id;

  async function run(task: () => Promise<unknown>): Promise<boolean> {
    setBusy(true);
    setStatus(null);
    try {
      await task();
      await load();
      return true;
    } catch (err) {
      setStatus(
        err instanceof ApiClientError && err.message === 'memory_secret'
          ? t('memories.errors.secret')
          : err instanceof ApiClientError && err.message === 'memory_sensitive_without_consent'
            ? t('memories.errors.sensitive', { name })
            : t('memories.errors.generic'),
      );
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function add() {
    const content = draft.trim();
    if (!content) return;
    const ok = await run(() =>
      client.createMemory({
        petId,
        kind: 'semantic',
        content,
        allowSensitive: allowSensitive || undefined,
      }),
    );
    if (ok) {
      setDraft('');
      setAllowSensitive(false);
    }
  }

  return (
    <ScrollView
      style={{ backgroundColor: theme.bg }}
      contentContainerStyle={{ padding: 20, gap: 16 }}
    >
      <Title>{t('memories.title')}</Title>
      <Body muted>{t('memories.intro', { name })}</Body>
      {approvals.length > 0 && (
        <Card>
          <Body>{t('memories.approvalsTitle', { name })}</Body>
          {approvals.map((a) => (
            <View key={a.id} style={{ gap: 8 }}>
              <Body>{a.summary}</Body>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Button
                  label={t('memories.approve')}
                  disabled={busy}
                  onPress={() => {
                    setAwaiting((ids) => [...ids, a.taskId]);
                    void run(() => client.decideApproval(a.id, 'approve'));
                  }}
                />
                <Button
                  label={t('memories.reject')}
                  variant="secondary"
                  disabled={busy}
                  onPress={() => void run(() => client.decideApproval(a.id, 'reject'))}
                />
              </View>
            </View>
          ))}
        </Card>
      )}
      <Card>
        <Field
          label={t('memories.add')}
          placeholder={t('memories.placeholder', { name })}
          value={draft}
          maxLength={500}
          multiline
          onChangeText={setDraft}
        />
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Switch value={allowSensitive} onValueChange={setAllowSensitive} />
          <Text style={{ color: theme.text, flex: 1 }}>{t('memories.allowSensitive')}</Text>
        </View>
        <Button
          label={t('memories.save')}
          disabled={busy || draft.trim() === ''}
          onPress={() => void add()}
        />
      </Card>
      {status && <Body>{status}</Body>}
      {memories.length === 0 && <Body muted>{t('memories.empty')}</Body>}
      {memories.map((m) => (
        <Card key={m.id}>
          <Text style={{ color: theme.muted, fontSize: 12 }}>
            {t(`memories.kinds.${m.kind}`)} · {t(`memories.source.${m.source}`, { name })}
            {m.sensitivity === 'sensitive' ? ` · ${t('memories.sensitive')}` : ''}
          </Text>
          <Body>{m.content}</Body>
          <Button
            label={t('memories.delete')}
            variant="secondary"
            disabled={busy}
            onPress={() => void run(() => client.deleteMemory(m.id))}
          />
        </Card>
      ))}
    </ScrollView>
  );
}
