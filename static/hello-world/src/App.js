import React, { useEffect, useState } from 'react';
import { invoke } from '@forge/bridge';
import { ReactFlow, Background, Controls } from '@xyflow/react';
import '@xyflow/react/dist/style.css';

export default function App() {
  const [graph, setGraph] = useState({ nodes: [], edges: [], fixOptions: [], issueKey: '' });
  const [status, setStatus] = useState('');

  useEffect(() => {
    invoke('getBlastRadiusGraph').then(setGraph);
  }, []);

  const handleApplyFix = async (option) => {
    setStatus(`Applying: ${option.title}...`);
    const res = await invoke('runFixFromUI', {
      issueKey: graph.issueKey,
      actionType: option.actionType,
      details: option.payload,
    });
    setStatus(res.message);
  };

  return (
    <div style={{ fontFamily: 'sans-serif', padding: '8px' }}>
      <div style={{ height: '280px', border: '1px solid #DFE1E6', borderRadius: '6px' }}>
        <ReactFlow nodes={graph.nodes} edges={graph.edges} fitView>
          <Background />
          <Controls />
        </ReactFlow>
      </div>

      <h4 style={{ marginTop: '14px', marginBottom: '8px' }}>Recommended Fixes (Rovo)</h4>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {graph.fixOptions.map((opt) => (
          <div key={opt.id} style={{ padding: '10px', border: '1px solid #DFE1E6', borderRadius: '6px' }}>
            <strong>{opt.title}</strong>
            <p style={{ margin: '4px 0 8px', fontSize: '12px', color: '#5E6C84' }}>{opt.rationale}</p>
            <button
              onClick={() => handleApplyFix(opt)}
              style={{ background: '#0052CC', color: '#fff', border: 'none', padding: '6px 12px', borderRadius: '4px', cursor: 'pointer' }}
            >
              Apply Fix
            </button>
          </div>
        ))}
      </div>

      {status && <p style={{ marginTop: '10px', color: '#006644', fontWeight: 'bold' }}>{status}</p>}
    </div>
  );
}