// The sample sets the bank is made from, each pinned to a commit. Every licence text was read at that commit.

const CC0 = { licence: 'CC0-1.0', licenceUrl: 'https://creativecommons.org/publicdomain/zero/1.0/' };

export const SETS = {
    salamander: {
        title: 'Salamander Grand Piano V3',
        author: 'Alexander Holm (SFZ mapping: kinwie; retune: Markus Fiedler)',
        licence: 'CC-BY-3.0',
        licenceUrl: 'https://creativecommons.org/licenses/by/3.0/',
        repo: 'sfzinstruments/SalamanderGrandPiano',
        commit: '3382bf9496bba2486f5ab0de55a264d1dfc38404',
        licenceFiles: ['LICENSE', 'README.md'],
    },
    vsco2: {
        title: 'VS Chamber Orchestra 2: Community Edition',
        author: 'Sam Gossner and Simon Dalzell, Versilian Studios (cutting: Elan Hickler)',
        ...CC0,
        repo: 'sgossner/VSCO-2-CE',
        commit: '6dd651d55dde97fd4028699be9d4481f26917891',
        licenceFiles: ['LICENSE', 'README.md'],
    },
    virtuosity: {
        title: 'Virtuosity Drums',
        author: 'Versilian Studios (drums: Austin McMahon; some percussion: Karoryfer)',
        ...CC0,
        repo: 'sfzinstruments/virtuosity_drums',
        commit: '9f04cf9a734527edfbb0a4eee1f674e45bbf71bc',
        licenceFiles: ['LICENSE'],
    },
    generaluser: {
        title: 'GeneralUser GS 2.0.3',
        author: 'S. Christian Collins',
        licence: 'GeneralUser GS License v2.0',
        licenceUrl: 'https://github.com/mrbumpy409/GeneralUser-GS/blob/684543d5e5efaef08d02be50dcda8d552478fa60/documentation/LICENSE.txt',
        // PRD D24: the credits page repeats this wherever the set is named.
        caveat: 'Its author cannot be certain of the origin of every sample.',
        repo: 'mrbumpy409/GeneralUser-GS',
        commit: '684543d5e5efaef08d02be50dcda8d552478fa60',
        licenceFiles: ['documentation/LICENSE.txt'],
        bank: 'GeneralUser-GS.sf2',
    },
};

/** Our own synths are no sample set, but every sound names one. */
export const SYNTH_SET = {
    id: 'mintbeats-synths',
    title: 'Mintbeats synths',
    author: 'MintPlayer',
    licence: 'Apache-2.0',
    licenceUrl: 'https://www.apache.org/licenses/LICENSE-2.0',
    source: 'https://github.com/MintPlayer/MintPlayer.Spark/tree/master/libs/music/engine/src/synths',
};
