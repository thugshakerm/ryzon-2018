#include "rt.h"

WASM_IMPORT(js_fmod) uint32_t js_fmod(uint32_t id, uint32_t a0, uint32_t a1, uint32_t a2, uint32_t a3, uint32_t sp);

#define FMOD_LOADED 0x100u
#define FMOD_CALLBACK 0x101u

void H__ZN4FMOD3DSP9setBypassEb(Cpu *c) { c->r[0] = js_fmod(0u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD3DSP17getParameterFloatEiPfPci(Cpu *c) { c->r[0] = js_fmod(1u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD3DSP17setParameterFloatEif(Cpu *c) { c->r[0] = js_fmod(2u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD6System13set3DSettingsEfff(Cpu *c) { c->r[0] = js_fmod(3u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD6System10getVersionEPj(Cpu *c) { c->r[0] = js_fmod(4u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD6System13getNumDriversEPi(Cpu *c) { c->r[0] = js_fmod(5u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD6System9getDriverEPi(Cpu *c) { c->r[0] = js_fmod(6u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD6System13getDriverInfoEiPciP9FMOD_GUIDPiP16FMOD_SPEAKERMODES4_(Cpu *c) { c->r[0] = js_fmod(7u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H_FMOD_System_Create(Cpu *c) { c->r[0] = js_fmod(8u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD6System9setOutputE15FMOD_OUTPUTTYPE(Cpu *c) { c->r[0] = js_fmod(9u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD6System4initEijPv(Cpu *c) { c->r[0] = js_fmod(10u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H_FMOD_Roblox_getVersion0x00011009(Cpu *c) { c->r[0] = js_fmod(11u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD6System9setDriverEi(Cpu *c) { c->r[0] = js_fmod(12u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD6System17setSoftwareFormatEi16FMOD_SPEAKERMODEi(Cpu *c) { c->r[0] = js_fmod(13u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD6System18createChannelGroupEPKcPPNS_12ChannelGroupE(Cpu *c) { c->r[0] = js_fmod(14u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD14ChannelControl9setVolumeEf(Cpu *c) { c->r[0] = js_fmod(15u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD14ChannelControl7getMuteEPb(Cpu *c) { c->r[0] = js_fmod(16u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD14ChannelControl15getSystemObjectEPPNS_6SystemE(Cpu *c) { c->r[0] = js_fmod(17u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD6System19setReverbPropertiesEiPK22FMOD_REVERB_PROPERTIES(Cpu *c) { c->r[0] = js_fmod(18u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H_FMOD_Debug_Initialize(Cpu *c) { c->r[0] = js_fmod(19u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD6System21getMasterChannelGroupEPPNS_12ChannelGroupE(Cpu *c) { c->r[0] = js_fmod(20u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD6System9createDSPEPK20FMOD_DSP_DESCRIPTIONPPNS_3DSPE(Cpu *c) { c->r[0] = js_fmod(21u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD3DSP16setChannelFormatEji16FMOD_SPEAKERMODE(Cpu *c) { c->r[0] = js_fmod(22u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD14ChannelControl6addDSPEiPNS_3DSPE(Cpu *c) { c->r[0] = js_fmod(23u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD3DSP7releaseEv(Cpu *c) { c->r[0] = js_fmod(24u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD6System17getSoftwareFormatEPiP16FMOD_SPEAKERMODES1_(Cpu *c) { c->r[0] = js_fmod(25u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD5Sound7releaseEv(Cpu *c) { c->r[0] = js_fmod(26u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H_FMOD_Memory_GetStats(Cpu *c) { c->r[0] = js_fmod(27u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD6System23set3DListenerAttributesEiPK11FMOD_VECTORS3_S3_S3_(Cpu *c) { c->r[0] = js_fmod(28u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD6System6updateEv(Cpu *c) {
    uint32_t sound, callback;
    uint32_t system = c->r[0];
    while ((sound = js_fmod(FMOD_LOADED, 0, 0, 0, 0, c->r[13])) != 0) {
        callback = js_fmod(FMOD_CALLBACK, sound, 0, 0, 0, c->r[13]);
        if (callback) rt_guest_call(c, callback, 2, sound, 0u);
    }
    c->r[0] = system;
    c->r[0] = js_fmod(29u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]);
}
void H__ZN4FMOD14ChannelControl9getVolumeEPf(Cpu *c) { c->r[0] = js_fmod(30u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD14ChannelControl7setMuteEb(Cpu *c) { c->r[0] = js_fmod(31u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD6System11getCPUUsageEPfS1_S1_S1_S1_(Cpu *c) { c->r[0] = js_fmod(32u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD6System18getChannelsPlayingEPiS1_(Cpu *c) { c->r[0] = js_fmod(33u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD6System15createDSPByTypeE13FMOD_DSP_TYPEPPNS_3DSPE(Cpu *c) { c->r[0] = js_fmod(34u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD12ChannelGroup8addGroupEPS0_bPPNS_13DSPConnectionE(Cpu *c) { c->r[0] = js_fmod(35u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD6System11createSoundEPKcjP22FMOD_CREATESOUNDEXINFOPPNS_5SoundE(Cpu *c) { c->r[0] = js_fmod(36u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD6System10getChannelEiPPNS_7ChannelE(Cpu *c) { c->r[0] = js_fmod(37u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD12ChannelGroup14getParentGroupEPPS0_(Cpu *c) { c->r[0] = js_fmod(38u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD12ChannelGroup12getNumGroupsEPi(Cpu *c) { c->r[0] = js_fmod(39u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD12ChannelGroup8getGroupEiPPS0_(Cpu *c) { c->r[0] = js_fmod(40u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD12ChannelGroup14getNumChannelsEPi(Cpu *c) { c->r[0] = js_fmod(41u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD14ChannelControl10getNumDSPsEPi(Cpu *c) { c->r[0] = js_fmod(42u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD14ChannelControl6getDSPEiPPNS_3DSPE(Cpu *c) { c->r[0] = js_fmod(43u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD7Channel15getChannelGroupEPPNS_12ChannelGroupE(Cpu *c) { c->r[0] = js_fmod(44u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD7Channel15getCurrentSoundEPPNS_5SoundE(Cpu *c) { c->r[0] = js_fmod(45u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD5Sound7getNameEPci(Cpu *c) { c->r[0] = js_fmod(46u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD5Sound9getLengthEPjj(Cpu *c) { c->r[0] = js_fmod(47u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD3DSP7getTypeEP13FMOD_DSP_TYPE(Cpu *c) { c->r[0] = js_fmod(48u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H_FMOD_Sound_GetOpenState(Cpu *c) { c->r[0] = js_fmod(49u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H_FMOD_Sound_GetUserData(Cpu *c) { c->r[0] = js_fmod(50u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD6System7releaseEv(Cpu *c) { c->r[0] = js_fmod(51u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD14ChannelControl9removeDSPEPNS_3DSPE(Cpu *c) { c->r[0] = js_fmod(52u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD7Channel15setChannelGroupEPNS_12ChannelGroupE(Cpu *c) { c->r[0] = js_fmod(53u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD14ChannelControl4stopEv(Cpu *c) { c->r[0] = js_fmod(54u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD5Sound12getOpenStateEP14FMOD_OPENSTATEPjPbS4_(Cpu *c) { c->r[0] = js_fmod(55u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD6System9playSoundEPNS_5SoundEPNS_12ChannelGroupEbPPNS_7ChannelE(Cpu *c) { c->r[0] = js_fmod(56u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD5Sound11getDefaultsEPfPi(Cpu *c) { c->r[0] = js_fmod(57u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD14ChannelControl9getPausedEPb(Cpu *c) { c->r[0] = js_fmod(58u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD7Channel12setFrequencyEf(Cpu *c) { c->r[0] = js_fmod(59u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD14ChannelControl19set3DMinMaxDistanceEff(Cpu *c) { c->r[0] = js_fmod(60u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD7Channel12setLoopCountEi(Cpu *c) { c->r[0] = js_fmod(61u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD14ChannelControl7getModeEPj(Cpu *c) { c->r[0] = js_fmod(62u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD14ChannelControl7setModeEj(Cpu *c) { c->r[0] = js_fmod(63u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD14ChannelControl15set3DAttributesEPK11FMOD_VECTORS3_S3_(Cpu *c) { c->r[0] = js_fmod(64u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD14ChannelControl9setPausedEb(Cpu *c) { c->r[0] = js_fmod(65u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD7Channel11getPositionEPjj(Cpu *c) { c->r[0] = js_fmod(66u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD7Channel11setPositionEjj(Cpu *c) { c->r[0] = js_fmod(67u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD3DSP18getMeteringEnabledEPbS1_(Cpu *c) { c->r[0] = js_fmod(68u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD3DSP18setMeteringEnabledEbb(Cpu *c) { c->r[0] = js_fmod(69u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD3DSP15getMeteringInfoEP22FMOD_DSP_METERING_INFOS2_(Cpu *c) { c->r[0] = js_fmod(70u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD12ChannelGroup7releaseEv(Cpu *c) { c->r[0] = js_fmod(71u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD3DSP16setParameterDataEiPvj(Cpu *c) { c->r[0] = js_fmod(72u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD3DSP14disconnectFromEPS0_PNS_13DSPConnectionE(Cpu *c) { c->r[0] = js_fmod(73u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }
void H__ZN4FMOD3DSP8addInputEPS0_PPNS_13DSPConnectionE23FMOD_DSPCONNECTION_TYPE(Cpu *c) { c->r[0] = js_fmod(74u, c->r[0], c->r[1], c->r[2], c->r[3], c->r[13]); }

static const char *const fmod_names[] = {
    "DSP::setBypass",
    "DSP::getParameterFloat",
    "DSP::setParameterFloat",
    "System::set3DSettings",
    "System::getVersion",
    "System::getNumDrivers",
    "System::getDriver",
    "System::getDriverInfo",
    "FMOD_System_Create",
    "System::setOutput",
    "System::init",
    "FMOD_Roblox_getVersion0x00011009",
    "System::setDriver",
    "System::setSoftwareFormat",
    "System::createChannelGroup",
    "ChannelControl::setVolume",
    "ChannelControl::getMute",
    "ChannelControl::getSystemObject",
    "System::setReverbProperties",
    "FMOD_Debug_Initialize",
    "System::getMasterChannelGroup",
    "System::createDSP",
    "DSP::setChannelFormat",
    "ChannelControl::addDSP",
    "DSP::release",
    "System::getSoftwareFormat",
    "Sound::release",
    "FMOD_Memory_GetStats",
    "System::set3DListenerAttributes",
    "System::update",
    "ChannelControl::getVolume",
    "ChannelControl::setMute",
    "System::getCPUUsage",
    "System::getChannelsPlaying",
    "System::createDSPByType",
    "ChannelGroup::addGroup",
    "System::createSound",
    "System::getChannel",
    "ChannelGroup::getParentGroup",
    "ChannelGroup::getNumGroups",
    "ChannelGroup::getGroup",
    "ChannelGroup::getNumChannels",
    "ChannelControl::getNumDSPs",
    "ChannelControl::getDSP",
    "Channel::getChannelGroup",
    "Channel::getCurrentSound",
    "Sound::getName",
    "Sound::getLength",
    "DSP::getType",
    "FMOD_Sound_GetOpenState",
    "FMOD_Sound_GetUserData",
    "System::release",
    "ChannelControl::removeDSP",
    "Channel::setChannelGroup",
    "ChannelControl::stop",
    "Sound::getOpenState",
    "System::playSound",
    "Sound::getDefaults",
    "ChannelControl::getPaused",
    "Channel::setFrequency",
    "ChannelControl::set3DMinMaxDistance",
    "Channel::setLoopCount",
    "ChannelControl::getMode",
    "ChannelControl::setMode",
    "ChannelControl::set3DAttributes",
    "ChannelControl::setPaused",
    "Channel::getPosition",
    "Channel::setPosition",
    "DSP::getMeteringEnabled",
    "DSP::setMeteringEnabled",
    "DSP::getMeteringInfo",
    "ChannelGroup::release",
    "DSP::setParameterData",
    "DSP::disconnectFrom",
    "DSP::addInput",
};

WASM_EXPORT(rt_fmod_count) uint32_t rt_fmod_count(void) { return 75u; }
WASM_EXPORT(rt_fmod_name) uint32_t rt_fmod_name(uint32_t id) { return id < 75u ? (uint32_t)(uintptr_t)fmod_names[id] : 0; }
