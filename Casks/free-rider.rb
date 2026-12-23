cask "free-rider" do
  arch arm: "arm64", intel: "x64"

  version "0.43.0"
  sha256 arm:   "aeb6bea755f2d060cad8f2d9545df3316a13a27b8a2335398f8663c7d2496268",
         intel: "62cb21634eda5a22ca9327236d18f1912cb2ef6b89407b1952d82cfdde5598e2"

  url "https://github.com/dohyeon-kr/free-rider/releases/download/v#{version}/Free-Rider-#{version}-mac-#{arch}.dmg",
      verified: "github.com/dohyeon-kr/free-rider/"
  name "Free Rider"
  desc "All-free, open-source, local-first API client"
  homepage "https://dohyeon-kr.github.io/free-rider/"

  auto_updates true
  depends_on macos: ">= :ventura"

  app "Free Rider.app"
end
